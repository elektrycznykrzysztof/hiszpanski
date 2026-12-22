import { formatLessonName, type LessonPair, type LessonSource, type LessonSummary } from '@hiszpanski/shared'
import type { Prisma } from '../../generated/prisma/client'
import type { Db, Tx } from '../../platform/db'
import { notFound } from '../../platform/http-errors'

export interface LessonRow {
  id: number
  number: number
  title: string | null
  sourceId: string | null
  sourceUnit: number | null
  sourcePart: number | null
  createdAt: Date
}

export interface LessonSourceInput {
  sourceId: string
  sourceUnit: number
  sourcePart: number
}

/**
 * Next number from the counter: a deleted lesson's number is not reused while other lessons
 * exist, and numbering starts at 1 again once there are none. The counter row is locked in a
 * separate statement first, so the second one sees lessons committed by a parallel request.
 */
async function nextLessonNumber(tx: Tx): Promise<number> {
  await tx.$queryRaw`SELECT value FROM counters WHERE name = 'lesson_number' FOR UPDATE`
  const rows = await tx.$queryRaw<{ value: number }[]>`
    UPDATE counters SET value = CASE WHEN EXISTS (SELECT 1 FROM lessons) THEN value + 1 ELSE 1 END
    WHERE name = 'lesson_number' RETURNING value`
  const value = rows[0]?.value
  if (value === undefined) throw new Error('Lesson counter is missing; run migrations')
  return value
}

export async function insertLesson(db: Db | Tx, title: string | null, source: LessonSourceInput | null = null): Promise<LessonRow> {
  const create = async (tx: Tx) => {
    const number = await nextLessonNumber(tx)
    return tx.lesson.create({ data: { number, title, ...(source ?? {}) } })
  }
  return '$transaction' in db ? (db as Db).$transaction(create) : create(db)
}

export async function findLesson(db: Db | Tx, number: number): Promise<LessonRow> {
  const lesson = await db.lesson.findUnique({ where: { number } })
  if (!lesson) throw notFound(`Nie znaleziono lekcji ${number}`)
  return lesson
}

interface CountRow {
  lesson_id: number
  pairs: bigint
  new_cards: bigint
}

export async function listLessonSummaries(db: Db): Promise<LessonSummary[]> {
  // The user's own lessons first, then the course in unit and part order.
  const lessons = await db.lesson.findMany({
    orderBy: [
      { sourceId: { sort: 'asc', nulls: 'first' } },
      { sourceUnit: { sort: 'asc', nulls: 'first' } },
      { sourcePart: { sort: 'asc', nulls: 'first' } },
      { number: 'asc' },
    ],
  })
  const counts = await db.$queryRaw<CountRow[]>`
    SELECT le.lesson_id,
           COUNT(DISTINCT le.entry_id) AS pairs,
           COUNT(c.id) FILTER (WHERE rs.introduced_at IS NULL) AS new_cards
    FROM lesson_entries le
    JOIN cards c ON c.entry_id = le.entry_id
    LEFT JOIN review_states rs ON rs.card_id = c.id
    WHERE le.status = 'ACTIVE'
    GROUP BY le.lesson_id`
  const byLesson = new Map(counts.map((row) => [row.lesson_id, row]))
  return lessons.map((lesson) => toSummary(lesson, byLesson.get(lesson.id)))
}

export function lessonSource(lesson: Pick<LessonRow, 'sourceId' | 'sourceUnit' | 'sourcePart'>): LessonSource | null {
  return lesson.sourceId !== null && lesson.sourceUnit !== null
    ? { id: lesson.sourceId, unit: lesson.sourceUnit, part: lesson.sourcePart }
    : null
}

export function toSummary(lesson: LessonRow, counts?: Pick<CountRow, 'pairs' | 'new_cards'>): LessonSummary {
  const source = lessonSource(lesson)
  return {
    number: lesson.number,
    title: lesson.title,
    source,
    displayName: formatLessonName(lesson.number, lesson.title, source),
    pairCount: Number(counts?.pairs ?? 0),
    newCardCount: Number(counts?.new_cards ?? 0),
    createdAt: lesson.createdAt.toISOString(),
  }
}

export async function lessonCounts(db: Db, lessonId: number): Promise<CountRow | undefined> {
  const rows = await db.$queryRaw<CountRow[]>`
    SELECT le.lesson_id,
           COUNT(DISTINCT le.entry_id) AS pairs,
           COUNT(c.id) FILTER (WHERE rs.introduced_at IS NULL) AS new_cards
    FROM lesson_entries le
    JOIN cards c ON c.entry_id = le.entry_id
    LEFT JOIN review_states rs ON rs.card_id = c.id
    WHERE le.lesson_id = ${lessonId} AND le.status = 'ACTIVE'
    GROUP BY le.lesson_id`
  return rows[0]
}

/** A lesson item as stored; the recording state is added by the audio module. */
export type StoredLessonPair = Omit<LessonPair, 'audio'>

const ITEM_INCLUDE = {
  entry: { include: { lessons: { where: { status: 'ACTIVE' as const }, include: { lesson: { select: { number: true } } } } } },
}

type ItemRow = Prisma.LessonEntryGetPayload<{ include: typeof ITEM_INCLUDE }>

function toPair(row: ItemRow): StoredLessonPair {
  return {
    itemId: row.id,
    entryId: row.entryId,
    position: row.position,
    spanish: row.entry.spanish,
    polish: row.entry.polish,
    sourcePage: row.sourcePage,
    needsReview: row.entry.needsReview,
    origin: row.origin === 'SOURCE' ? 'source' : 'manual',
    edited: row.edited,
    version: row.version,
    sharedWith: row.entry.lessons
      .filter((link) => link.lessonId !== row.lessonId)
      .map((link) => link.lesson.number)
      .sort((a, b) => a - b),
  }
}

/** Active items of the lesson, in list order. Removed items are left out everywhere. */
export async function listLessonPairs(db: Db | Tx, lessonId: number): Promise<StoredLessonPair[]> {
  const rows = await db.lessonEntry.findMany({
    where: { lessonId, status: 'ACTIVE' },
    orderBy: { position: 'asc' },
    include: ITEM_INCLUDE,
  })
  return rows.map(toPair)
}

export async function findLessonItem(db: Db | Tx, itemId: number): Promise<StoredLessonPair | null> {
  const row = await db.lessonEntry.findUnique({ where: { id: itemId }, include: ITEM_INCLUDE })
  return row ? toPair(row) : null
}
