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

/**
 * Finds the entry for an item: the identical pair if it exists; otherwise the lesson's own entry
 * with the same Spanish text gets the new translation in place (keeping its learning history
 * and its recording); otherwise a new entry.
 */
async function resolveEntry(
  tx: Tx,
  item: CourseItem,
  byPair: Map<string, StoredEntry>,
  ownBySpanish: Map<string, StoredEntry>,
  result: CourseImportResult,
): Promise<StoredEntry> {
  const spanishKey = normalizeForKey(item.spanish)
  const polishKey = normalizeForKey(item.polish)
  const key = pairKey(spanishKey, polishKey)
  const found = byPair.get(key)
  if (found) return found
  const own = ownBySpanish.get(spanishKey)
  let entry: StoredEntry
  if (own) {
    ownBySpanish.delete(spanishKey)
    byPair.delete(pairKey(own.spanishKey, own.polishKey))
    entry = await tx.vocabularyEntry.update({ where: { id: own.id }, data: { polish: item.polish, polishKey }, select: ENTRY_FIELDS })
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

async function replaceLinks(tx: Tx, lessonId: number, links: { entryId: number; page: number }[]): Promise<void> {
  const ids = links.map((l) => l.entryId)
  await tx.lessonEntry.deleteMany({ where: { lessonId, entryId: { notIn: ids } } })
  // Two steps so the (lesson, position) unique constraint never sees a temporary duplicate.
  await tx.$executeRaw`UPDATE lesson_entries SET position = -position WHERE lesson_id = ${lessonId}`
  const positions = links.map((_, i) => i + 1)
  const pages = links.map((l) => l.page)
  await tx.$executeRaw`
    UPDATE lesson_entries le SET position = d.pos, source_page = d.page
    FROM unnest(${ids}::int[], ${positions}::int[], ${pages}::int[]) AS d(entry_id, pos, page)
    WHERE le.lesson_id = ${lessonId} AND le.entry_id = d.entry_id`
  const linked = new Set((await tx.lessonEntry.findMany({ where: { lessonId }, select: { entryId: true } })).map((l) => l.entryId))
  await tx.lessonEntry.createMany({
    data: links
      .map((l, i) => ({ lessonId, entryId: l.entryId, position: i + 1, sourcePage: l.page }))
      .filter((l) => !linked.has(l.entryId)),
  })
}

/**
 * Parts that the unit no longer needs (the data got shorter) lose their pairs; the lesson is
 * removed unless a session is still running in it.
 */
async function dropStaleParts(tx: Tx, course: CourseDefinition, unit: number, parts: number): Promise<void> {
  const stale = await tx.lesson.findMany({
    where: { sourceId: course.sourceId, sourceUnit: unit, sourcePart: { gt: parts } },
    select: { id: true, sessions: { where: { status: 'ACTIVE' }, select: { id: true } } },
  })
  for (const lesson of stale) {
    await tx.lessonEntry.deleteMany({ where: { lessonId: lesson.id } })
    if (lesson.sessions.length === 0) await tx.lesson.delete({ where: { id: lesson.id } })
  }
}

async function importUnit(tx: Tx, course: CourseDefinition, unit: UnitDefinition, items: CourseItem[], result: CourseImportResult) {
  const unique = uniqueItems(items)
  const stored = await tx.vocabularyEntry.findMany({
    where: { spanishKey: { in: unique.map((i) => normalizeForKey(i.spanish)) } },
    select: ENTRY_FIELDS,
  })
  const byPair = new Map(stored.map((e) => [pairKey(e.spanishKey, e.polishKey), e]))
  // Pairs may move between parts of a unit, so translations are matched across the whole unit.
  const own = await tx.lessonEntry.findMany({
    where: { lesson: { sourceId: course.sourceId, sourceUnit: unit.unit } },
    select: { entry: { select: ENTRY_FIELDS } },
  })
  const wanted = new Set(unique.map((i) => pairKey(i.spanish, i.polish)))
  // Only the unit's entries that are no longer wanted as they are may take a new translation.
  const ownBySpanish = new Map(
    own.map((l) => l.entry).filter((e) => !wanted.has(pairKey(e.spanishKey, e.polishKey))).map((e) => [e.spanishKey, e]),
  )
  const parts = splitIntoParts(unique, MAX_PAIRS_PER_LESSON)
  for (const [index, partItems] of parts.entries()) {
    const part = index + 1
    const lesson = await upsertLesson(tx, course, unit.unit, part, partTitle(unit.title, part, parts.length), result)
    const links: { entryId: number; page: number }[] = []
    for (const item of partItems) {
      const entry = await resolveEntry(tx, item, byPair, ownBySpanish, result)
      await syncSpeech(tx, entry, item, result)
      links.push({ entryId: entry.id, page: item.page })
    }
    await replaceLinks(tx, lesson.id, links)
    await ensureCards(tx, links.map((l) => l.entryId))
    result.pairs += links.length
  }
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
