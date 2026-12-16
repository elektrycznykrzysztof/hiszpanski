import type { LessonAudioStatus } from './audio'

export interface LessonSummary {
  number: number
  title: string | null
  displayName: string
  pairCount: number
  newCardCount: number
  createdAt: string
}

export interface LessonPair {
  entryId: number
  position: number
  spanish: string
  polish: string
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

export function formatLessonName(number: number, title: string | null): string {
  const base = `Lekcja ${number}`
  return title ? `${base} — ${title}` : base
}

export type SsmlProfile = 'azure' | 'custom'

export const SSML_PROFILES: readonly SsmlProfile[] = ['azure', 'custom']
