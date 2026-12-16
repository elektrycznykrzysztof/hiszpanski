import { AUDIO_VARIANTS } from '@hiszpanski/shared'
import type { TtsConfig } from '../../config'
import type { Db, Tx } from '../../platform/db'
import { recordingKey, recordingSpec, type RecordingSpec } from './recording-spec'

export interface PlannedRecording {
  key: string
  spec: RecordingSpec
}

export interface ClaimedJob {
  id: number
  key: string
  text: string
  variant: string
  provider: string
  voice: string
  rate: string
  format: string
  attempts: number
}

export const LOCK_DURATION_MS = 2 * 60_000
export const AUTH_ERROR_PREFIX = 'auth:'

export function planRecordings(tts: TtsConfig, spanishTexts: string[]): PlannedRecording[] {
  const unique = [...new Set(spanishTexts)]
  return unique.flatMap((text) =>
    AUDIO_VARIANTS.map((variant) => {
      const spec = recordingSpec(tts, text, variant)
      return { key: recordingKey(spec), spec }
    }),
  )
}

/** Registers jobs; an existing key (any status) is left untouched, so concurrent imports never duplicate work. */
export async function enqueueRecordings(tx: Tx | Db, planned: PlannedRecording[], now: Date): Promise<number> {
  if (planned.length === 0) return 0
  const result = await tx.pronunciationAsset.createMany({
    data: planned.map(({ key, spec }) => ({
      key,
      text: spec.text,
      variant: spec.variant,
      provider: spec.provider,
      voice: spec.voice,
      rate: spec.rate,
      format: spec.format,
      nextAttemptAt: now,
    })),
    skipDuplicates: true,
  })
  return result.count
}

/** Atomically claims one due job (or one whose lock expired after a crash) with SKIP LOCKED. */
export async function claimNextJob(db: Db, now: Date): Promise<ClaimedJob | null> {
  const lockedUntil = new Date(now.getTime() + LOCK_DURATION_MS)
  const rows = await db.$queryRaw<ClaimedJob[]>`
    UPDATE pronunciation_assets
    SET status = 'PROCESSING', locked_until = ${lockedUntil}, attempts = attempts + 1, updated_at = ${now}
    WHERE id = (
      SELECT id FROM pronunciation_assets
      WHERE (status = 'PENDING' AND next_attempt_at <= ${now})
         OR (status = 'PROCESSING' AND locked_until < ${now})
      ORDER BY next_attempt_at, id
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, key, text, variant, provider, voice, rate, format, attempts`
  return rows[0] ?? null
}

export async function markReady(db: Db, id: number, byteSize: number): Promise<void> {
  await db.pronunciationAsset.update({
    where: { id },
    data: { status: 'READY', byteSize, lockedUntil: null, lastError: null },
  })
}

export async function scheduleRetry(db: Db, id: number, retryAt: Date, error: string): Promise<void> {
  await db.pronunciationAsset.update({
    where: { id },
    data: { status: 'PENDING', nextAttemptAt: retryAt, lockedUntil: null, lastError: error },
  })
}

export async function markFailed(db: Db, id: number, error: string): Promise<void> {
  await db.pronunciationAsset.update({
    where: { id },
    data: { status: 'FAILED', lockedUntil: null, lastError: error },
  })
}

export async function hasAuthFailure(db: Db): Promise<boolean> {
  const count = await db.pronunciationAsset.count({
    where: { status: 'FAILED', lastError: { startsWith: AUTH_ERROR_PREFIX } },
  })
  return count > 0
}
