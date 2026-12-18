import { MAX_PAIRS_PER_LESSON, type CourseImportResult } from '@hiszpanski/shared'
import { inTransaction, type Db, type Tx } from '../../platform/db'
import { linkReadyRecordings } from '../audio/audio-repository'
import { ensureCards } from '../import/import-commit'
import { normalizeForKey, pairKey } from '../import/text-normalize'
import { insertLesson } from '../lessons/lesson-repository'
import type { CourseDefinition } from './course-catalog'
import { partTitle, splitIntoParts, type CourseItem } from './course-data'

interface StoredEntry {
  id: number
  spanishKey: string
  polishKey: string
  speechText: string
  needsReview: boolean
}

const ENTRY_FIELDS = { id: true, spanishKey: true, polishKey: true, speechText: true, needsReview: true } as const

function emptyResult(): CourseImportResult {
  return { lessonsCreated: 0, lessonsUpdated: 0, pairs: 0, entriesCreated: 0, translationsUpdated: 0, speechTextsUpdated: 0, recordingsLinked: 0 }
}

/** Same Spanish + Polish twice in a unit is one pair; the first occurrence keeps its page. */
function uniqueItems(items: CourseItem[]): CourseItem[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const key = pairKey(item.spanish, item.polish)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

type UnitDefinition = CourseDefinition['units'][number]

async function upsertLesson(tx: Tx, course: CourseDefinition, unit: number, part: number, title: string, result: CourseImportResult) {
  const existing = await tx.lesson.findUnique({
    where: { sourceId_sourceUnit_sourcePart: { sourceId: course.sourceId, sourceUnit: unit, sourcePart: part } },
  })
  if (!existing) {
    result.lessonsCreated++
    return insertLesson(tx, title, { sourceId: course.sourceId, sourceUnit: unit, sourcePart: part })
  }
  result.lessonsUpdated++
  return existing.title === title ? existing : tx.lesson.update({ where: { id: existing.id }, data: { title } })
}

/** Stable identity of a book item inside its unit: survives user edits and re-imports. */
export function sourceKeyOf(unit: number, item: Pick<CourseItem, 'spanish' | 'polish'>): string {
  return `${unit}|${normalizeForKey(item.spanish)}|${normalizeForKey(item.polish)}`
}

/**
 * Entry for a book item: the identical pair if it exists; otherwise the entry of an unmodified
 * item that disappeared from the data with the same Spanish text gets the new translation in
 * place (keeping its learning history and recording); otherwise a new entry.
 */
async function resolveEntry(
  tx: Tx,
  item: CourseItem,
  byPair: Map<string, StoredEntry>,
  replaced: StoredEntry | null,
  result: CourseImportResult,
): Promise<StoredEntry> {
  const spanishKey = normalizeForKey(item.spanish)
  const polishKey = normalizeForKey(item.polish)
  const key = pairKey(spanishKey, polishKey)
  const found = byPair.get(key)
  if (found) return found
  let entry: StoredEntry
  if (replaced) {
    byPair.delete(pairKey(replaced.spanishKey, replaced.polishKey))
    entry = await tx.vocabularyEntry.update({ where: { id: replaced.id }, data: { polish: item.polish, polishKey }, select: ENTRY_FIELDS })
    result.translationsUpdated++
  } else {
    entry = await tx.vocabularyEntry.create({
      data: { spanish: item.spanish, polish: item.polish, spanishKey, polishKey, speechText: item.speechText, needsReview: item.needsReview },
      select: ENTRY_FIELDS,
    })
    result.entriesCreated++
  }
  byPair.set(key, entry)
  return entry
}

/** A changed speech text drops the old recording link; linkReadyRecordings or the queue fills it in. */
async function syncSpeech(tx: Tx, entry: StoredEntry, item: CourseItem, result: CourseImportResult): Promise<void> {
  const speechChanged = entry.speechText !== item.speechText
  if (!speechChanged && entry.needsReview === item.needsReview) return
  if (speechChanged) result.speechTextsUpdated++
  await tx.vocabularyEntry.update({
    where: { id: entry.id },
    data: { speechText: item.speechText, needsReview: item.needsReview, ...(speechChanged ? { audioAssetId: null } : {}) },
  })
  entry.speechText = item.speechText
  entry.needsReview = item.needsReview
}

interface UnitRow {
  id: number
  lessonId: number
  entryId: number
  sourceKey: string | null
  origin: 'SOURCE' | 'MANUAL'
  status: 'ACTIVE' | 'REMOVED'
  edited: boolean
  entry: StoredEntry
}

/** Temporary positions far below any real one; renumber() assigns the final order. */
let temporaryPosition = -1_500_000_000

/**
 * Puts the book item into `lessonId`, reusing its existing row (moved between parts if needed)
 * or a manual row of the same pair, so the original never appears twice. Returns the row id.
 */
async function placeRow(
  tx: Tx,
  lessonId: number,
  row: UnitRow | undefined,
  entryId: number,
  sourceKey: string,
  sourcePage: number,
): Promise<number> {
  const clash = await tx.lessonEntry.findUnique({ where: { lessonId_entryId: { lessonId, entryId } } })
  if (clash && clash.id !== row?.id) {
    if (row) await tx.lessonEntry.delete({ where: { id: row.id } })
    await tx.lessonEntry.update({ where: { id: clash.id }, data: { sourceKey, sourcePage } })
    return clash.id
  }
  if (row) {
    await tx.lessonEntry.update({ where: { id: row.id }, data: { lessonId, entryId, sourceKey, sourcePage } })
    return row.id
  }
  const created = await tx.lessonEntry.create({
    data: { lessonId, entryId, sourceKey, sourcePage, origin: 'SOURCE', position: temporaryPosition-- },
  })
  return created.id
}

/** Book items first in book order, then the user's own items in their previous order. */
async function renumber(tx: Tx, lessonId: number, bookOrder: number[]): Promise<void> {
  const rows = await tx.lessonEntry.findMany({ where: { lessonId }, orderBy: { position: 'asc' }, select: { id: true } })
  const inBook = new Set(bookOrder)
  const ids = [...bookOrder, ...rows.map((r) => r.id).filter((id) => !inBook.has(id))]
  const positions = ids.map((_, i) => i + 1)
  // Two steps so the (lesson, position) unique constraint never sees a temporary duplicate.
  await tx.$executeRaw`UPDATE lesson_entries SET position = -id WHERE lesson_id = ${lessonId}`
  await tx.$executeRaw`
    UPDATE lesson_entries le SET position = d.pos
    FROM unnest(${ids}::int[], ${positions}::int[]) AS d(id, pos)
    WHERE le.id = d.id`
}

/**
 * Parts that the unit no longer needs (the data got shorter) lose their book items; the
 * lesson is removed when nothing of the user's is left in it and no session is running.
 */
async function dropStaleParts(tx: Tx, course: CourseDefinition, unit: number, parts: number): Promise<void> {
  const stale = await tx.lesson.findMany({
    where: { sourceId: course.sourceId, sourceUnit: unit, sourcePart: { gt: parts } },
    select: { id: true, sessions: { where: { status: 'ACTIVE' }, select: { id: true } } },
  })
  for (const lesson of stale) {
    await tx.lessonEntry.deleteMany({ where: { lessonId: lesson.id, origin: 'SOURCE', edited: false } })
    const left = await tx.lessonEntry.count({ where: { lessonId: lesson.id } })
    if (left === 0 && lesson.sessions.length === 0) await tx.lesson.delete({ where: { id: lesson.id } })
  }
}

async function importUnit(tx: Tx, course: CourseDefinition, unit: UnitDefinition, items: CourseItem[], result: CourseImportResult) {
  const unique = uniqueItems(items)
  const parts = splitIntoParts(unique, MAX_PAIRS_PER_LESSON)
  const lessons = []
  for (const [index] of parts.entries()) {
    lessons.push(await upsertLesson(tx, course, unit.unit, index + 1, partTitle(unit.title, index + 1, parts.length), result))
  }
  const unitLessons = await tx.lesson.findMany({ where: { sourceId: course.sourceId, sourceUnit: unit.unit }, select: { id: true } })
  const unitLessonIds = unitLessons.map((l) => l.id)
  // Items may move between parts of a unit, so they are matched across the whole unit.
  const rows: UnitRow[] = await tx.lessonEntry.findMany({
    where: { lessonId: { in: unitLessonIds } },
    select: { id: true, lessonId: true, entryId: true, sourceKey: true, origin: true, status: true, edited: true, entry: { select: ENTRY_FIELDS } },
  })
  const byKey = new Map(rows.filter((r) => r.sourceKey !== null).map((r) => [r.sourceKey as string, r]))
  const wanted = new Set(unique.map((i) => sourceKeyOf(unit.unit, i)))
  const replaceable = new Map(
    rows
      .filter((r) => r.origin === 'SOURCE' && r.sourceKey && !wanted.has(r.sourceKey) && !r.edited && r.status === 'ACTIVE')
      .map((r) => [r.entry.spanishKey, r]),
  )
  const stored = await tx.vocabularyEntry.findMany({
    where: { spanishKey: { in: unique.map((i) => normalizeForKey(i.spanish)) } },
    select: ENTRY_FIELDS,
  })
  const byPair = new Map(stored.map((e) => [pairKey(e.spanishKey, e.polishKey), e]))
  const kept = new Set<number>()
  const entryIds: number[] = []

  for (const [index, partItems] of parts.entries()) {
    const lesson = lessons[index] as { id: number }
    const order: number[] = []
    for (const item of partItems) {
      const key = sourceKeyOf(unit.unit, item)
      let row = byKey.get(key)
      if (row && (row.edited || row.status === 'REMOVED')) {
        // The user's correction or removal wins over the book; only the page reference follows the data.
        await tx.lessonEntry.update({ where: { id: row.id }, data: { sourcePage: item.page } })
        kept.add(row.id)
        if (row.lessonId === lesson.id) order.push(row.id)
        continue
      }
      let replaced: StoredEntry | null = null
      if (!row) {
        row = replaceable.get(normalizeForKey(item.spanish))
        if (row) {
          replaceable.delete(row.entry.spanishKey)
          replaced = row.entry
        }
      }
      const entry = await resolveEntry(tx, item, byPair, replaced, result)
      await syncSpeech(tx, entry, item, result)
      const id = await placeRow(tx, lesson.id, row, entry.id, key, item.page)
      kept.add(id)
      order.push(id)
      entryIds.push(entry.id)
      result.pairs++
    }
    await renumber(tx, lesson.id, order)
  }
  // Book items that are no longer in the data disappear, unless the user changed them.
  await tx.lessonEntry.deleteMany({
    where: { lessonId: { in: unitLessonIds }, origin: 'SOURCE', edited: false, id: { notIn: [...kept] } },
  })
  await ensureCards(tx, entryIds)
  await dropStaleParts(tx, course, unit.unit, parts.length)
}

/**
 * Idempotent: each unit is split into lessons of at most 25 pairs, found by (source id, unit,
 * part), so a re-import updates the same lessons and never creates copies. Progress, sessions and recordings are kept. Never synthesizes.
 */
export async function importCourse(db: Db, course: CourseDefinition, items: CourseItem[]): Promise<CourseImportResult> {
  const result = emptyResult()
  await inTransaction(db, async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${course.sourceId}))`
    for (const unit of course.units) {
      const unitItems = items.filter((i) => i.unit === unit.unit)
      if (unitItems.length > 0) await importUnit(tx, course, unit, unitItems, result)
    }
    result.recordingsLinked = await linkReadyRecordings(tx)
  }, 120_000)
  return result
}
