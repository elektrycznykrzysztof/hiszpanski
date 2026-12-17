import type { AudioConfig } from '@hiszpanski/shared'
import { SLOW_PLAYBACK_RATE } from '@hiszpanski/shared'
import { createHash } from 'node:crypto'
import type { TtsConfig } from '../../config'
import { cleanText, normalizeSpeech } from '../import/text-normalize'

export const RECORDING_KEY_VERSION = 2
export const RECORDING_PROVIDER = 'azure'
export const RECORDING_LANGUAGE = 'es-ES'
export const RECORDING_FORMAT = 'audio-24khz-48kbitrate-mono-mp3'

export interface RecordingSpec {
  provider: string
  language: string
  voice: string
  rate: string
  format: string
  /** Normalized speech text (see normalizeSpeech). */
  text: string
}

export function isSynthesisConfigured(tts: TtsConfig): boolean {
  return tts.provider === 'azure' && Boolean(tts.azureKey && tts.azureRegion)
}

export function describeAudioConfig(tts: TtsConfig): AudioConfig {
  return {
    mode: tts.provider,
    synthesisAvailable: isSynthesisConfigured(tts),
    browserFallback: tts.browserFallback,
    slowPlaybackRate: SLOW_PLAYBACK_RATE,
  }
}

/** One recording per speech text: "Wolniej" and "Powtórz" reuse the same MP3. */
export function recordingSpec(tts: TtsConfig, speechText: string): RecordingSpec {
  return {
    provider: RECORDING_PROVIDER,
    language: RECORDING_LANGUAGE,
    voice: tts.voice,
    rate: tts.rate,
    format: RECORDING_FORMAT,
    text: normalizeSpeech(speechText),
  }
}

function sha256(fields: unknown[]): string {
  return createHash('sha256').update(JSON.stringify(fields), 'utf8').digest('hex')
}

/**
 * SHA-256 over a JSON array (unambiguous: every field is a quoted, escaped string or number).
 * Lesson, page, translation and direction are deliberately not part of the key.
 */
export function recordingKey(spec: RecordingSpec): string {
  return sha256([RECORDING_KEY_VERSION, spec.provider, spec.language, spec.voice, spec.rate, spec.format, spec.text])
}

/**
 * File name (without .mp3) used by the previous, file-based version for the normal-speed
 * recording. Needed only to import those files into the database without new synthesis.
 */
export function legacyFileKey(tts: TtsConfig, spanish: string): string {
  return sha256([1, RECORDING_PROVIDER, RECORDING_LANGUAGE, tts.voice, tts.rate, RECORDING_FORMAT, cleanText(spanish)])
}

export function checksumOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}
