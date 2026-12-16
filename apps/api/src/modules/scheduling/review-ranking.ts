import { REVIEW_SESSION_LIMIT } from '@hiszpanski/shared'
import { daysBetween, type LocalDay } from '../../platform/calendar'

export interface ReviewCandidate {
  cardId: number
  entryId: number
  dueDay: LocalDay
  intervalDays: number
  easeFactor: number
  lastReviewedAt: Date | null
  /** Results of the most recent attempts, newest first (true = passed). */
  recentResults: boolean[]
}

export const RANKING_WEIGHTS = { delay: 1, errors: 1.5, ease: 1 } as const
export const MAX_RELATIVE_DELAY = 3
export const RECENT_ATTEMPTS = 5

export function relativeDelay(candidate: ReviewCandidate, today: LocalDay): number {
  const overdue = Math.max(0, daysBetween(candidate.dueDay, today))
  return Math.min(overdue / Math.max(candidate.intervalDays, 1), MAX_RELATIVE_DELAY)
}

export function recentErrorRate(candidate: ReviewCandidate): number {
  const recent = candidate.recentResults.slice(0, RECENT_ATTEMPTS)
  if (recent.length === 0) return 0
  return recent.filter((passed) => !passed).length / recent.length
}

/** 0 for EF ≥ 2.5, 1 for the minimum EF of 1.3. */
export function easeDifficulty(candidate: ReviewCandidate): number {
  return (2.5 - Math.min(candidate.easeFactor, 2.5)) / 1.2
}

export function priorityScore(candidate: ReviewCandidate, today: LocalDay): number {
  return (
    RANKING_WEIGHTS.delay * relativeDelay(candidate, today) +
    RANKING_WEIGHTS.errors * recentErrorRate(candidate) +
    RANKING_WEIGHTS.ease * easeDifficulty(candidate)
  )
}

function reviewedTime(candidate: ReviewCandidate): number {
  return candidate.lastReviewedAt?.getTime() ?? Number.NEGATIVE_INFINITY
}

/** Ties: earlier due day, then longest since last review, then lower card id. */
export function compareByPriority(today: LocalDay) {
  return (a: ReviewCandidate, b: ReviewCandidate): number =>
    priorityScore(b, today) - priorityScore(a, today) ||
    a.dueDay.localeCompare(b.dueDay) ||
    reviewedTime(a) - reviewedTime(b) ||
    a.cardId - b.cardId
}

function compareByStaleness(a: ReviewCandidate, b: ReviewCandidate): number {
  return reviewedTime(a) - reviewedTime(b) || a.cardId - b.cardId
}

export interface ReviewSelection {
  selected: ReviewCandidate[]
  left: number
}

/**
 * Picks at most `limit` due cards by priority. When more cards are due than fit, a tenth of the
 * slots goes to the least recently practised cards, so low-priority cards cannot starve.
 */
export function selectReviewCards(
  candidates: ReviewCandidate[],
  today: LocalDay,
  limit: number = REVIEW_SESSION_LIMIT,
): ReviewSelection {
  const ranked = [...candidates].sort(compareByPriority(today))
  if (ranked.length <= limit) return { selected: ranked, left: 0 }
  const reserved = Math.max(1, Math.ceil(limit / 10))
  const byPriority = ranked.slice(0, limit - reserved)
  const stalest = ranked
    .slice(limit - reserved)
    .sort(compareByStaleness)
    .slice(0, reserved)
  const chosen = new Set([...byPriority, ...stalest])
  return { selected: ranked.filter((c) => chosen.has(c)), left: ranked.length - chosen.size }
}

/** Difficulty-only ranking for optional practice when nothing is due. */
export function selectPracticeCards(candidates: ReviewCandidate[], limit: number): ReviewCandidate[] {
  const difficulty = (c: ReviewCandidate) => RANKING_WEIGHTS.errors * recentErrorRate(c) + easeDifficulty(c)
  return [...candidates]
    .sort((a, b) => difficulty(b) - difficulty(a) || compareByStaleness(a, b))
    .slice(0, limit)
}
