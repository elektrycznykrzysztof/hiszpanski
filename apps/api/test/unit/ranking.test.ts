import { describe, expect, test } from 'bun:test'
import { priorityScore, selectReviewCards, type ReviewCandidate } from '../../src/modules/scheduling/review-ranking'

const today = '2026-04-10'

function candidate(cardId: number, overrides: Partial<ReviewCandidate> = {}): ReviewCandidate {
  return {
    cardId,
    entryId: cardId,
    dueDay: today,
    intervalDays: 6,
    easeFactor: 2.5,
    lastReviewedAt: new Date('2026-04-04T10:00:00Z'),
    recentResults: [true],
    ...overrides,
  }
}

describe('review ranking', () => {
  test('overdue, error-prone and low-EF cards rank higher', () => {
    const base = candidate(1)
    expect(priorityScore(candidate(2, { dueDay: '2026-04-04' }), today)).toBeGreaterThan(priorityScore(base, today))
    expect(priorityScore(candidate(3, { recentResults: [false, false, true] }), today)).toBeGreaterThan(priorityScore(base, today))
    expect(priorityScore(candidate(4, { easeFactor: 1.3 }), today)).toBeGreaterThan(priorityScore(base, today))
  })

  test('relative delay is capped', () => {
    const veryLate = candidate(1, { dueDay: '2025-01-01', intervalDays: 1 })
    expect(priorityScore(veryLate, today)).toBe(3)
  })

  test('ties break by due day, then staleness, then card id', () => {
    const a = candidate(5, { lastReviewedAt: new Date('2026-04-01T00:00:00Z') })
    const b = candidate(4, { lastReviewedAt: new Date('2026-04-02T00:00:00Z') })
    const c = candidate(3, { lastReviewedAt: new Date('2026-04-02T00:00:00Z') })
    expect(selectReviewCards([b, c, a], today).selected.map((x) => x.cardId)).toEqual([5, 3, 4])
  })

  test('70 due cards → at most 50 selected, 20 left for the next session', () => {
    const cards = Array.from({ length: 70 }, (_, i) => candidate(i + 1))
    const { selected, left } = selectReviewCards(cards, today, 50)
    expect(selected).toHaveLength(50)
    expect(left).toBe(20)
    expect(new Set(selected.map((c) => c.cardId)).size).toBe(50)
  })

  test('reserves slots for the least recently practised cards', () => {
    const hard = Array.from({ length: 60 }, (_, i) =>
      candidate(i + 1, { recentResults: [false], lastReviewedAt: new Date('2026-04-09T00:00:00Z') }),
    )
    const forgotten = Array.from({ length: 10 }, (_, i) =>
      candidate(100 + i, { recentResults: [true], lastReviewedAt: new Date(`2025-0${(i % 9) + 1}-01T00:00:00Z`) }),
    )
    const { selected } = selectReviewCards([...hard, ...forgotten], today, 50)
    const reserved = selected.filter((c) => c.cardId >= 100)
    expect(reserved).toHaveLength(5)
  })

  test('small queues are not padded', () => {
    expect(selectReviewCards([candidate(1), candidate(2), candidate(3)], today).selected).toHaveLength(3)
  })
})
