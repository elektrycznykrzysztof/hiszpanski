import type { AudioStats, AudioMode } from './audio'

export interface CourseUnitInfo {
  unit: number
  title: string
  firstPage: number
  lastPage: number
}

/** A course unit is split into lessons with at most this many pairs. */
export const MAX_PAIRS_PER_LESSON = 25

export interface CourseLessonAudio extends AudioStats {
  unit: number
  part: number
  /** Number of lessons the unit is split into. */
  parts: number
  title: string
  /** Null until the course was imported. */
  lessonNumber: number | null
  displayName: string
  /** Coverage of the book: items of this lesson in the source data vs the active word list. */
  sourceItems: number
  removedSourceItems: number
  editedItems: number
  manualItems: number
}

export interface CourseOverview {
  sourceId: string
  title: string
  imported: boolean
  units: CourseUnitInfo[]
  lessons: CourseLessonAudio[]
  /** Utterances shared by several lessons are counted once. */
  total: AudioStats
  mode: AudioMode
  synthesisAvailable: boolean
  pausedReason: string | null
  voice: string
  format: string
}

export interface CourseImportResult {
  lessonsCreated: number
  lessonsUpdated: number
  pairs: number
  entriesCreated: number
  translationsUpdated: number
  speechTextsUpdated: number
  /** Pairs linked to recordings that already existed: no synthesis needed. */
  recordingsLinked: number
}
