export type AudioVariant = 'normal' | 'slow'

export const AUDIO_VARIANTS: readonly AudioVariant[] = ['normal', 'slow']

export type AudioMode = 'azure' | 'browser'

export interface AudioConfig {
  mode: AudioMode
  /** Azure key and region present; synthesis may run. */
  synthesisAvailable: boolean
  browserFallback: boolean
  slowRate: number
  normalRate: number
}

export interface LessonAudioStatus {
  mode: AudioMode
  synthesisAvailable: boolean
  ready: number
  missing: number
  queued: number
  failed: number
  /** Polish hint shown when synthesis is paused (e.g. rejected key). */
  pausedReason: string | null
}

export interface FillMissingResult {
  queued: number
}
