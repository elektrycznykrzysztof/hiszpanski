/** Pure queue-ordering rules used by the session use cases. */

export const CORRECTION_GAP = 3

function countBy<T>(items: T[], entryOf: (item: T) => number): Map<number, number> {
  const counts = new Map<number, number>()
  for (const item of items) counts.set(entryOf(item), (counts.get(entryOf(item)) ?? 0) + 1)
  return counts
}

/** True when `rest` can still be ordered without two equal neighbours, given the previous entry. */
function arrangeable(counts: Map<number, number>, length: number, previous: number): boolean {
  for (const [entry, count] of counts) {
    const limit = entry === previous ? Math.floor(length / 2) : Math.ceil(length / 2)
    if (count > limit) return false
  }
  return true
}

/**
 * Reorders items so that the two directions of the same pair are not adjacent when another
 * order is possible. Keeps the original (priority) order wherever that stays feasible.
 */
export function spreadSiblings<T>(items: T[], entryOf: (item: T) => number): T[] {
  const rest = [...items]
  const counts = countBy(rest, entryOf)
  const result: T[] = []
  while (rest.length > 0) {
    const previous = result.length > 0 ? entryOf(result[result.length - 1] as T) : undefined
    const index = pickNext(rest, counts, entryOf, previous)
    const [next] = rest.splice(index, 1)
    const entry = entryOf(next as T)
    counts.set(entry, (counts.get(entry) ?? 1) - 1)
    result.push(next as T)
  }
  return result
}

function pickNext<T>(rest: T[], counts: Map<number, number>, entryOf: (item: T) => number, previous: number | undefined): number {
  let fallback = -1
  for (let i = 0; i < rest.length; i++) {
    const entry = entryOf(rest[i] as T)
    if (entry === previous) continue
    if (fallback === -1) fallback = i
    counts.set(entry, (counts.get(entry) ?? 1) - 1)
    const ok = arrangeable(counts, rest.length - 1, entry)
    counts.set(entry, (counts.get(entry) ?? 0) + 1)
    if (ok) return i
  }
  return fallback === -1 ? 0 : fallback
}

/**
 * Index in the pending queue where a failed card returns: after `gap` other cards, or at the
 * end of a short queue. Moves further back to avoid sitting next to its sibling direction.
 */
export function correctionIndex(pendingEntryIds: number[], entryId: number, gap: number = CORRECTION_GAP): number {
  const start = Math.min(gap, pendingEntryIds.length)
  for (let index = start; index <= pendingEntryIds.length; index++) {
    const before = pendingEntryIds[index - 1]
    const after = pendingEntryIds[index]
    if (before !== entryId && after !== entryId) return index
  }
  return start
}

/** Fisher–Yates shuffle with an injectable random source for deterministic tests. */
export function shuffle<T>(items: T[], random: () => number): T[] {
  const result = [...items]
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[result[i], result[j]] = [result[j] as T, result[i] as T]
  }
  return result
}
