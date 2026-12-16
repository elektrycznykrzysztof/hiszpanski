import type { AudioConfig, AudioVariant } from '@hiszpanski/shared'
import { createHash } from 'node:crypto'
import type { TtsConfig } from '../../config'
import { cleanText } from '../import/text-normalize'

export const RECORDING_FORMAT_VERSION = 1
export const RECORDING_LANGUAGE = 'es-ES'
export const RECORDING_FORMAT = 'audio-24khz-48kbitrate-mono-mp3'

export interface RecordingSpec {
  provider: string
  language: string
  voice: string
  rate: string
  format: string
  variant: AudioVariant
  text: string
}

export function isSynthesisConfigured(tts: TtsConfig): boolean {
  return tts.provider === 'azure' && tts.cacheEnabled && Boolean(tts.azureKey && tts.azureRegion)
}

/** Recorded files are served only in Azure mode with caching enabled. */
export function areRecordingsServed(tts: TtsConfig): boolean {
  return tts.provider === 'azure' && tts.cacheEnabled
}

export function describeAudioConfig(tts: TtsConfig): AudioConfig {
  return {
    mode: tts.provider,
    synthesisAvailable: isSynthesisConfigured(tts),
    browserFallback: tts.browserFallback,
    normalRate: Number(tts.normalRate),
    slowRate: Number(tts.slowRate),
  }
}

export function recordingSpec(tts: TtsConfig, spanish: string, variant: AudioVariant): RecordingSpec {
  return {
    provider: 'azure',
    language: RECORDING_LANGUAGE,
    voice: tts.voice,
    rate: variant === 'slow' ? tts.slowRate : tts.normalRate,
    format: RECORDING_FORMAT,
    variant,
    text: cleanText(spanish),
  }
}

/**
 * SHA-256 over a JSON array (unambiguous: every field is a quoted, escaped string or number).
 * Lesson, direction and translation are deliberately not part of the key.
 */
export function recordingKey(spec: RecordingSpec): string {
  const fields = [RECORDING_FORMAT_VERSION, spec.provider, spec.language, spec.voice, spec.rate, spec.format, spec.text]
  return createHash('sha256').update(JSON.stringify(fields), 'utf8').digest('hex')
}
