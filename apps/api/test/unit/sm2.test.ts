import { describe, expect, test } from 'bun:test'
import { addDays, localDay } from '../../src/platform/calendar'
import { INITIAL_SM2_STATE, nextEaseFactor, scheduleReview } from '../../src/modules/scheduling/sm2'

describe('SM-2 variant', () => {
  test('grades 4, 4, 4 from a new card give intervals 1, 6, 15', () => {
    let state = INITIAL_SM2_STATE
    let day = '2026-03-02'
    const intervals: number[] = []
    for (let i = 0; i < 3; i++) {
      const next = scheduleReview(state, 4, day)
      intervals.push(next.intervalDays)
      expect(next.dueDay).toBe(addDays(day, next.intervalDays))
      state = next
      day = next.dueDay
    }
    expect(intervals).toEqual([1, 6, 15])
    expect(state.easeFactor).toBe(2.5)
  })

  test('a failure resets the streak and schedules tomorrow', () => {
    const learned = { repetitions: 3, intervalDays: 15, easeFactor: 2.5 }
    const result = scheduleReview(learned, 2, '2026-05-10')
    expect(result).toMatchObject({ repetitions: 0, intervalDays: 1, dueDay: '2026-05-11', needsCorrection: true })
    expect(result.easeFactor).toBeCloseTo(2.18, 6)
    expect(scheduleReview(result, 4, '2026-05-11').intervalDays).toBe(1)
  })

  test('ease factor follows the formula and never drops below 1.3', () => {
    expect(nextEaseFactor(2.5, 5)).toBeCloseTo(2.6, 6)
    expect(nextEaseFactor(2.5, 3)).toBeCloseTo(2.36, 6)
    expect(nextEaseFactor(2.5, 0)).toBeCloseTo(1.7, 6)
    let ef = 2.5
    for (let i = 0; i < 20; i++) ef = nextEaseFactor(ef, 0)
    expect(ef).toBe(1.3)
  })

  test('uses previous interval and previous EF for the third and later reviews', () => {
    const state = { repetitions: 2, intervalDays: 6, easeFactor: 2.0 }
    expect(scheduleReview(state, 5, '2026-01-01').intervalDays).toBe(12)
  })

  test('calendar days in Europe/Warsaw across the DST change', () => {
    const tz = 'Europe/Warsaw'
    // 2026-03-29 02:00 → 03:00 local. 23:30 UTC on 28 March is already 29 March locally.
    expect(localDay(new Date('2026-03-28T22:30:00Z'), tz)).toBe('2026-03-28')
    expect(localDay(new Date('2026-03-28T23:30:00Z'), tz)).toBe('2026-03-29')
    expect(scheduleReview(INITIAL_SM2_STATE, 4, localDay(new Date('2026-03-28T23:30:00Z'), tz)).dueDay).toBe('2026-03-30')
    // Autumn: 2026-10-25 03:00 → 02:00. 22:30 UTC on 25 Oct is 23:30 local (CET).
    expect(localDay(new Date('2026-10-25T22:30:00Z'), tz)).toBe('2026-10-25')
    expect(localDay(new Date('2026-10-25T23:30:00Z'), tz)).toBe('2026-10-26')
    expect(addDays('2026-10-24', 6)).toBe('2026-10-30')
  })
})
