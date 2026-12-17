import { PASSING_QUALITY, type Quality } from '@hiszpanski/shared'
import { addDays, type LocalDay } from '../../platform/calendar'

export interface Sm2State {
  repetitions: number
  intervalDays: number
  easeFactor: number
}

export interface Sm2Result extends Sm2State {
  dueDay: LocalDay
  needsCorrection: boolean
}

export const INITIAL_SM2_STATE: Sm2State = { repetitions: 0, intervalDays: 0, easeFactor: 2.5 }
export const MIN_EASE_FACTOR = 1.3

export function nextEaseFactor(previous: number, quality: Quality): number {
  const miss = 5 - quality
  const next = previous + 0.1 - miss * (0.08 + miss * 0.02)
  return Math.max(MIN_EASE_FACTOR, roundEase(next))
}

/** Avoids floating-point drift (2.5 + 0.1 - 0.1 ≠ 2.5) accumulating across reviews. */
function roundEase(value: number): number {
  return Math.round(value * 1e6) / 1e6
}

export function nextInterval(state: Sm2State, repetitions: number): number {
  if (repetitions === 1) return 1
  if (repetitions === 2) return 6
  return Math.ceil(state.intervalDays * state.easeFactor)
}

/**
 * SM-2 variant: interval from the previous EF, then EF update. A failed answer resets the
 * streak and makes the card due on the next calendar day.
 */
export function scheduleReview(state: Sm2State, quality: Quality, answeredDay: LocalDay): Sm2Result {
  const easeFactor = nextEaseFactor(state.easeFactor, quality)
  if (quality < PASSING_QUALITY) {
    return { repetitions: 0, intervalDays: 1, easeFactor, dueDay: addDays(answeredDay, 1), needsCorrection: true }
  }
  const repetitions = state.repetitions + 1
  const intervalDays = nextInterval(state, repetitions)
  return { repetitions, intervalDays, easeFactor, dueDay: addDays(answeredDay, intervalDays), needsCorrection: false }
}
