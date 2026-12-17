import type { AudioStats, RecordingState } from '@hiszpanski/shared'

/** One lesson link of an entry, with the state of the recording it would use. */
export interface UtteranceRow {
  lessonId: number
  speechText: string
  needsReview: boolean
  /** State of the utterance's recording (ready when the entry is linked to a READY MP3). */
  state: RecordingState
}

export function emptyStats(): AudioStats {
  return { pairs: 0, needsReview: 0, utterances: 0, ready: 0, missing: 0, missingCharacters: 0, pending: 0, uncertain: 0, failed: 0, reusedPairs: 0 }
}

/** Characters billed by Azure for a text (Unicode code points, not UTF-16 units). */
export function billedCharacters(text: string): number {
  return [...text].length
}

/**
 * Counts per distinct speech text: a text used by several pairs (or several lessons, when the
 * rows span the whole course) is one recording and is billed once.
 */
export function computeStats(rows: UtteranceRow[]): AudioStats {
  const stats = emptyStats()
  const states = new Map<string, RecordingState>()
  let speakablePairs = 0
  for (const row of rows) {
    stats.pairs++
    if (row.needsReview) {
      stats.needsReview++
      continue
    }
    speakablePairs++
    const known = states.get(row.speechText)
    if (known !== 'ready') states.set(row.speechText, row.state)
  }
  stats.utterances = states.size
  stats.reusedPairs = speakablePairs - states.size
  for (const [text, state] of states) {
    if (state === 'ready') {
      stats.ready++
      continue
    }
    stats.missing++
    stats.missingCharacters += billedCharacters(text)
    if (state === 'pending') stats.pending++
    if (state === 'uncertain') stats.uncertain++
    if (state === 'failed') stats.failed++
  }
  return stats
}
