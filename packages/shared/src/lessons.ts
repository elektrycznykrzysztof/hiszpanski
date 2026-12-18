import type { LessonAudioStatus, RecordingState } from './audio'

export interface LessonSource {
  id: string
  unit: number
  /** Part of the unit, 1..n (a unit is split into lessons of at most 25 pairs). */
  part: number | null
}

export interface LessonSummary {
  number: number
  title: string | null
  /** Set for lessons imported from a course (e.g. Aula Internacional Plus 1, unit 3). */
  source: LessonSource | null
  displayName: string
  pairCount: number
  newCardCount: number
  createdAt: string
}

export type LessonItemOrigin = 'source' | 'manual'

export interface LessonPair {
  /** Stable id of the item in this lesson (survives edits). */
  itemId: number
  entryId: number
  position: number
  spanish: string
  polish: string
  /** Printed page in the course book; null for the user's own lessons. */
  sourcePage: number | null
  needsReview: boolean
  /** "source" = from the course book, "manual" = added by the user ("Dodane ręcznie"). */
  origin: LessonItemOrigin
  /** Changed by the user ("Edytowano"). */
  edited: boolean
  /** Send back as expectedVersion when editing or removing. */
  version: number
  audio: RecordingState
  /** Other lessons that contain the same pair (they share learning history). */
  sharedWith: number[]
}

export interface LessonDetail extends LessonSummary {
  pairs: LessonPair[]
  audio: LessonAudioStatus
}

export interface CreateLessonRequest {
  title?: string | null
}

export const LESSON_TITLE_MAX_LENGTH = 120

export const AULA_SOURCE_ID = 'aula-internacional-plus-1'

export function formatLessonName(number: number, title: string | null, source: LessonSource | null = null): string {
  if (source?.id === AULA_SOURCE_ID) return title ? `Aula ${source.unit} — ${title}` : `Aula ${source.unit}`
  const base = `Lekcja ${number}`
  return title ? `${base} — ${title}` : base
}

export type SsmlProfile = 'azure' | 'custom'

export const SSML_PROFILES: readonly SsmlProfile[] = ['azure', 'custom']

export const LESSON_ITEM_MAX_LENGTH = 300

export interface AddLessonItemRequest {
  spanish: string
  polish: string
  /** Random id per save attempt; a retried or double-clicked save is applied once. */
  requestId: string
}

export interface UpdateLessonItemRequest extends AddLessonItemRequest {
  expectedVersion: number
}

export interface LessonItemResult {
  item: LessonPair
  /** True when a previously removed pair came back with its progress and recording. */
  restored: boolean
}

/** Error details of a 409 "duplicate": the identical pair already in this lesson. */
export interface DuplicateItemDetails {
  itemId: number
}

/** Error details of a 409 "conflict": someone saved a newer version (e.g. on another device). */
export interface ItemConflictDetails {
  current: LessonPair
}
