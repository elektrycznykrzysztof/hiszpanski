import type { Db, Tx } from '../../platform/db'
import { normalizeForKey, pairKey } from './text-normalize'

export interface ExistingEntry {
  id: number
  lessonIds: number[]
  lessonNumbers: number[]
}

/** Finds stored entries identical (after normalization) to the given pairs, keyed by `pairKey`. */
export async function findExistingEntries(
  db: Db | Tx,
  pairs: { spanish: string; polish: string }[],
): Promise<Map<string, ExistingEntry>> {
  const spanishKeys = [...new Set(pairs.map((p) => normalizeForKey(p.spanish)))]
  if (spanishKeys.length === 0) return new Map()
  const rows = await db.vocabularyEntry.findMany({
    where: { spanishKey: { in: spanishKeys } },
    include: { lessons: { where: { status: 'ACTIVE' }, include: { lesson: { select: { number: true } } } } },
  })
  const wanted = new Set(pairs.map((p) => pairKey(p.spanish, p.polish)))
  const result = new Map<string, ExistingEntry>()
  for (const row of rows) {
    const key = pairKey(row.spanishKey, row.polishKey)
    if (!wanted.has(key)) continue
    result.set(key, {
      id: row.id,
      lessonIds: row.lessons.map((l) => l.lessonId),
      lessonNumbers: row.lessons.map((l) => l.lesson.number).sort((a, b) => a - b),
    })
  }
  return result
}
