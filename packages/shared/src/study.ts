export type Direction = 'ES_PL' | 'PL_ES'

export const DIRECTION_LABELS: Record<Direction, string> = {
  ES_PL: 'Hiszpański → polski',
  PL_ES: 'Polski → hiszpański',
}

export type Quality = 0 | 2 | 3 | 4 | 5

export const QUALITIES: readonly Quality[] = [0, 2, 3, 4, 5]

export const QUALITY_LABELS: Record<Quality, string> = {
  0: 'Nie wiem',
  2: 'Błąd',
  3: 'Trudne',
  4: 'Dobrze',
  5: 'Łatwe',
}

export const PASSING_QUALITY = 3

export function isQuality(value: number): value is Quality {
  return (QUALITIES as readonly number[]).includes(value)
}

export type SessionKind = 'LEARN' | 'REVIEW' | 'PRACTICE'
export type SessionStatus = 'ACTIVE' | 'COMPLETED' | 'ABANDONED'
export type SessionStage = 1 | 2 | 3
export type SessionItemKind = 'PRIMARY' | 'CORRECTION' | 'ENCORE'

/** correct: exact match, accent: only Spanish diacritics missing, incorrect, unknown: "Nie wiem". */
export type AnswerVerdict = 'correct' | 'accent' | 'incorrect' | 'unknown'

export interface CheckResult {
  verdict: AnswerVerdict
  answer: string
  /** Canonical answer of the card in its original spelling. */
  expected: string
  /** Accepted variant the answer matched (may differ from `expected`). */
  matched: string | null
  acceptedVariants: string[]
  suggestedQuality: Quality
  overridden: boolean
}

export interface SessionCard {
  itemId: number
  cardId: number
  entryId: number
  direction: Direction
  prompt: string
  lessonNumbers: number[]
  kind: SessionItemKind
  stage: SessionStage
  checked: CheckResult | null
}

export interface SessionProgress {
  answered: number
  remaining: number
  corrections: number
}

export interface SessionSummary {
  firstAttempt: { correct: number; total: number }
  corrections: number
  afterCorrections: { passed: number; total: number }
  hardest: { spanish: string; polish: string; direction: Direction; errors: number }[]
  upcoming: { day: string; count: number }[]
}

export interface SessionState {
  id: number
  kind: SessionKind
  lessonNumber: number | null
  status: SessionStatus
  stage: SessionStage
  version: number
  progress: SessionProgress
  current: SessionCard | null
  summary: SessionSummary | null
  /** Due cards (today or overdue) left outside this session. */
  dueRemaining: number
  nextDueDay: string | null
}

export interface StartReviewResult {
  session: SessionState | null
  nextDueDay: string | null
}

export interface CheckRequest {
  expectedVersion: number
  answer: string
  giveUp: boolean
}

export interface OverrideRequest {
  expectedVersion: number
}

export interface GradeRequest {
  expectedVersion: number
  quality: Quality
}

export interface DashboardStats {
  today: string
  overdue: number
  dueToday: number
  nextDueDay: string | null
  activeSession: { id: number; kind: SessionKind; lessonNumber: number | null; stage: SessionStage } | null
  reminder: { show: boolean; message: string | null }
}

export const REVIEW_SESSION_LIMIT = 50
