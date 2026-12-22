export type AudioMode = 'azure' | 'browser'

/** "Wolniej" plays the same MP3 at this rate with pitch preserved; it never needs a second recording. */
export const SLOW_PLAYBACK_RATE = 0.85
/** Pause between the two plays of "Powtórz". */
export const REPEAT_PAUSE_MS = 1500

export interface AudioConfig {
  mode: AudioMode
  /** Azure key and region present on the server; synthesis may run after the user approves it. */
  synthesisAvailable: boolean
  browserFallback: boolean
  slowPlaybackRate: number
}

/** Per-recording state of an utterance (one MP3 per distinct speech text). */
export type RecordingState = 'ready' | 'missing' | 'pending' | 'uncertain' | 'failed' | 'review'

/**
 * Pre-synthesis summary. "utterances" are distinct speech texts; a text shared by several
 * pairs is one recording. Course totals count a text shared by several lessons once.
 */
export interface AudioStats {
  pairs: number
  /** Pairs marked for review: never synthesised. */
  needsReview: number
  utterances: number
  ready: number
  missing: number
  /** Characters of the missing utterances: what Azure would bill. */
  missingCharacters: number
  pending: number
  uncertain: number
  failed: number
  /** Pairs served by a recording that another pair already uses. */
  reusedPairs: number
}

export interface LessonAudioStatus extends AudioStats {
  mode: AudioMode
  synthesisAvailable: boolean
  /** Course lessons, and own lessons with words typed by the user; TXT imports are never sent to Azure. */
  generationAllowed: boolean
  /** Summary of only those texts that „Wygeneruj brakujące nagrania” covers in this lesson. */
  generation: AudioStats
  /** Polish hint shown when the queue is paused (e.g. rejected key). */
  pausedReason: string | null
}

export interface GenerateAudioRequest {
  /** The user saw the cost summary and accepted it. */
  confirmCost: boolean
}

export interface RetryUncertainRequest {
  /** The user accepted that Azure may bill these texts a second time. */
  acceptRepeatCost: boolean
}

export interface GenerateAudioResult {
  /** Recordings now waiting in the queue. */
  queued: number
  /** Recordings found ready (in the database or imported from old MP3 files) without synthesis. */
  reused: number
}

export interface EntryAudioState {
  state: RecordingState
}
