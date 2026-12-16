import { formatLessonName, type LessonPair, type LessonSummary } from '@hiszpanski/shared'
import type { Db, Tx } from '../../platform/db'
import { notFound } from '../../platform/http-errors'

export interface LessonRow {
  id: number
  number: number
  title: string | null
  createdAt: Date
}

/** Next lesson number from a locked counter row: atomic, gap-free, never derived from COUNT(*). */
async function nextLessonNumber(tx: Tx): Promise<number> {
  const rows = await tx.$queryRaw<{ value: number }[]>`
    UPDATE counters SET value = value + 1 WHERE name = 'lesson_number' RETURNING value`
  const value = rows[0]?.value
  if (value === undefined) throw new Error('Lesson counter is missing; run migrations')
  return value
}

export async function insertLesson(db: Db, title: string | null): Promise<LessonRow> {
  return db.$transaction(async (tx) => {
    const number = await nextLessonNumber(tx)
    return tx.lesson.create({ data: { number, title } })
  })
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
  const lessons = await db.lesson.findMany({ orderBy: { number: 'asc' } })
  const counts = await db.$queryRaw<CountRow[]>`
    SELECT le.lesson_id,
           COUNT(DISTINCT le.entry_id) AS pairs,
           COUNT(c.id) FILTER (WHERE rs.introduced_at IS NULL) AS new_cards
    FROM lesson_entries le
    JOIN cards c ON c.entry_id = le.entry_id
    LEFT JOIN review_states rs ON rs.card_id = c.id
    GROUP BY le.lesson_id`
  const byLesson = new Map(counts.map((row) => [row.lesson_id, row]))
  return lessons.map((lesson) => toSummary(lesson, byLesson.get(lesson.id)))
}

export function toSummary(lesson: LessonRow, counts?: Pick<CountRow, 'pairs' | 'new_cards'>): LessonSummary {
  return {
    number: lesson.number,
    title: lesson.title,
    displayName: formatLessonName(lesson.number, lesson.title),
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
    WHERE le.lesson_id = ${lessonId}
    GROUP BY le.lesson_id`
  return rows[0]
}

/** Pairs owned by the lesson, in import order. */
export async function listLessonPairs(db: Db | Tx, lessonId: number): Promise<LessonPair[]> {
  const rows = await db.lessonEntry.findMany({
    where: { lessonId },
    orderBy: { position: 'asc' },
    include: { entry: { include: { lessons: { include: { lesson: { select: { number: true } } } } } } },
  })
  return rows.map((row) => ({
    entryId: row.entryId,
    position: row.position,
    spanish: row.entry.spanish,
    polish: row.entry.polish,
    sharedWith: row.entry.lessons
      .filter((link) => link.lessonId !== row.lessonId)
      .map((link) => link.lesson.number)
      .sort((a, b) => a - b),
  }))
}
