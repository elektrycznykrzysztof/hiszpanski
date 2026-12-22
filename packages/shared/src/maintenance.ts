/** What the "Dane aplikacji" settings can remove right now. */
export interface DataSummary {
  lessons: number
  words: number
  /** Cards with any learning progress. */
  startedCards: number
  /** Stored answers (review history). */
  answers: number
}

export interface DeleteLessonsRequest {
  confirm: true
  /** Lesson numbers; numbers that no longer exist are ignored, so a repeated request is safe. */
  numbers: number[]
}

export interface DeleteLessonsResult {
  lessons: number
  /** Pairs deleted with their progress because no other lesson contains them. */
  words: number
}
