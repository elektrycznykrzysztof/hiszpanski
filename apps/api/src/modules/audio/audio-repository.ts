import type { Db, Tx } from '../../platform/db'
import { checksumOf, type RecordingSpec } from './recording-spec'

/** A recording job as claimed by the worker. */
export interface ClaimedJob {
  id: number
  key: string
  text: string
  provider: string
  voice: string
  rate: string
  format: string
  attempts: number
}

export interface PlannedRecording {
  key: string
  spec: RecordingSpec
}

export const LOCK_DURATION_MS = 2 * 60_000

/**
 * Links every entry without a recording to a READY recording of exactly its speech text.
 * Pure database work: this is how re-imports, shared phrases and translation changes reuse
 * existing MP3s without any synthesis. Returns the number of entries linked.
 */
export async function linkReadyRecordings(db: Db | Tx): Promise<number> {
  return db.$executeRaw`
    UPDATE vocabulary_entries v
    SET audio_asset_id = (
      SELECT a.id FROM pronunciation_assets a
      WHERE a.status = 'READY' AND a.text = v.speech_text
      ORDER BY a.ready_at DESC NULLS LAST, a.id DESC
      LIMIT 1
    )
    WHERE v.audio_asset_id IS NULL
      AND v.needs_review = false
      AND EXISTS (SELECT 1 FROM pronunciation_assets a WHERE a.status = 'READY' AND a.text = v.speech_text)`
}

/** Registers jobs; an existing key (any status) is left untouched, so concurrent clicks never duplicate work. */
export async function enqueueRecordings(db: Db | Tx, planned: PlannedRecording[], now: Date): Promise<number> {
  if (planned.length === 0) return 0
  const result = await db.pronunciationAsset.createMany({
    data: planned.map(({ key, spec }) => ({
      key,
      text: spec.text,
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

/**
 * Drops queued jobs whose text no longer belongs to any word, so nothing is synthesised (and
 * billed) for deleted words. Finished, running and uncertain recordings are kept.
 */
export async function cancelUnusedJobs(tx: Tx): Promise<number> {
  return tx.$executeRaw`
    DELETE FROM pronunciation_assets a
    WHERE a.status = 'PENDING'
      AND NOT EXISTS (SELECT 1 FROM vocabulary_entries v WHERE v.speech_text = a.text)`
}

/**
 * After a crash a job may stay PROCESSING with an expired lock. If the request was never sent
 * it simply goes back to the queue; if it was sent, Azure may already have billed it, so it is
 * marked UNCERTAIN ("do sprawdzenia") and waits for an explicit decision of the user.
 */
export async function recoverExpiredJobs(db: Db, now: Date): Promise<{ requeued: number; uncertain: number }> {
  const requeued = await db.$executeRaw`
    UPDATE pronunciation_assets
    SET status = 'PENDING', locked_until = NULL, next_attempt_at = ${now}, updated_at = ${now}
    WHERE status = 'PROCESSING' AND locked_until < ${now} AND request_sent_at IS NULL`
  const uncertain = await db.$executeRaw`
    UPDATE pronunciation_assets
    SET status = 'UNCERTAIN', locked_until = NULL, updated_at = ${now},
        last_error = 'Przerwano po wysłaniu żądania; nie wiadomo, czy Azure wykonał syntezę'
    WHERE status = 'PROCESSING' AND locked_until < ${now} AND request_sent_at IS NOT NULL`
  return { requeued, uncertain }
}

/**
 * Atomically claims one due job with SKIP LOCKED; two workers never get the same row.
 * Nothing is claimed while the queue is paused (e.g. after Azure rejected the key).
 */
export async function claimNextJob(db: Db, now: Date): Promise<ClaimedJob | null> {
  const lockedUntil = new Date(now.getTime() + LOCK_DURATION_MS)
  const rows = await db.$queryRaw<ClaimedJob[]>`
    UPDATE pronunciation_assets
    SET status = 'PROCESSING', locked_until = ${lockedUntil}, attempts = attempts + 1,
        request_sent_at = NULL, updated_at = ${now}
    WHERE id = (
      SELECT id FROM pronunciation_assets
      WHERE status = 'PENDING' AND next_attempt_at <= ${now}
        AND NOT EXISTS (SELECT 1 FROM settings WHERE id = 1 AND audio_paused_reason IS NOT NULL)
      ORDER BY next_attempt_at, id
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, key, text, provider, voice, rate, format, attempts`
  return rows[0] ?? null
}

/** Recorded right before the HTTP request leaves, so a crash afterwards is never resent blindly. */
export async function markRequestSent(db: Db, id: number, now: Date): Promise<void> {
  await db.pronunciationAsset.update({ where: { id }, data: { requestSentAt: now } })
}

/**
 * Stores the MP3 bytes, marks the recording READY and links every entry with this speech text,
 * all in one transaction: a recording is never READY without its bytes, nor the reverse.
 */
export async function storeRecording(db: Db, id: number, text: string, audio: Uint8Array, now: Date): Promise<void> {
  if (audio.byteLength === 0) throw new Error('Refusing to store an empty recording')
  await db.$transaction(async (tx) => {
    await tx.pronunciationAsset.update({
      where: { id },
      data: {
        status: 'READY',
        audio: Buffer.from(audio),
        byteSize: audio.byteLength,
        checksum: checksumOf(audio),
        readyAt: now,
        lockedUntil: null,
        lastError: null,
      },
    })
    await tx.$executeRaw`
      UPDATE vocabulary_entries SET audio_asset_id = ${id}
      WHERE speech_text = ${text} AND audio_asset_id IS NULL AND needs_review = false`
  })
}

export async function scheduleRetry(db: Db, id: number, retryAt: Date, error: string): Promise<void> {
  await db.pronunciationAsset.update({
    where: { id },
    data: { status: 'PENDING', nextAttemptAt: retryAt, lockedUntil: null, requestSentAt: null, lastError: error },
  })
}

export async function markFailed(db: Db, id: number, error: string): Promise<void> {
  await db.pronunciationAsset.update({ where: { id }, data: { status: 'FAILED', lockedUntil: null, lastError: error } })
}

export async function markUncertain(db: Db, id: number, error: string): Promise<void> {
  await db.pronunciationAsset.update({ where: { id }, data: { status: 'UNCERTAIN', lockedUntil: null, lastError: error } })
}

/** Auth error: the job did not run, it goes back to the queue and the whole queue pauses. */
export async function pauseQueue(db: Db, id: number, reason: string, now: Date): Promise<void> {
  await db.$transaction([
    db.pronunciationAsset.update({
      where: { id },
      data: { status: 'PENDING', lockedUntil: null, requestSentAt: null, nextAttemptAt: now, lastError: reason },
    }),
    db.settings.update({ where: { id: 1 }, data: { audioPausedReason: reason } }),
  ])
}

export async function resumeQueue(db: Db): Promise<void> {
  await db.settings.update({ where: { id: 1 }, data: { audioPausedReason: null } })
}

export async function queuePausedReason(db: Db | Tx): Promise<string | null> {
  const settings = await db.settings.findUnique({ where: { id: 1 }, select: { audioPausedReason: true } })
  return settings?.audioPausedReason ?? null
}
