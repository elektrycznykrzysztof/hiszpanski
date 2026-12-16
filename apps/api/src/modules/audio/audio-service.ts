import type { AudioVariant, LessonAudioStatus } from '@hiszpanski/shared'
import type { TtsConfig } from '../../config'
import type { Clock } from '../../platform/clock'
import type { Db } from '../../platform/db'
import { enqueueRecordings, hasAuthFailure, planRecordings, type PlannedRecording } from './audio-jobs'
import type { AudioStorage } from './audio-storage'
import { areRecordingsServed, isSynthesisConfigured, recordingKey, recordingSpec } from './recording-spec'

export const AUTH_HINT =
  'Azure odrzucił klucz. Sprawdź AZURE_SPEECH_KEY i AZURE_SPEECH_REGION, uruchom ponownie aplikację i kliknij „Uzupełnij brakujące nagrania”.'

export interface AudioServiceDeps {
  db: Db
  tts: TtsConfig
  storage: AudioStorage
  clock: Clock
  /** Wakes the worker after jobs were added or reset. */
  onJobsQueued: () => void
}

export class AudioService {
  constructor(private readonly deps: AudioServiceDeps) {}

  get synthesisEnabled(): boolean {
    return isSynthesisConfigured(this.deps.tts)
  }

  wakeWorker(): void {
    this.deps.onJobsQueued()
  }

  plan(spanishTexts: string[]): PlannedRecording[] {
    return planRecordings(this.deps.tts, spanishTexts)
  }

  async countMissing(spanishTexts: string[]): Promise<number> {
    const planned = this.plan(spanishTexts)
    const ready = await this.readyKeys(planned.map((p) => p.key))
    return planned.filter((p) => !ready.has(p.key)).length
  }

  async lessonStatus(spanishTexts: string[]): Promise<LessonAudioStatus> {
    const { tts, db } = this.deps
    const base = { mode: tts.provider, synthesisAvailable: this.synthesisEnabled }
    if (!areRecordingsServed(tts)) {
      return { ...base, ready: 0, missing: 0, queued: 0, failed: 0, pausedReason: null }
    }
    const planned = this.plan(spanishTexts)
    const keys = planned.map((p) => p.key)
    const ready = await this.readyKeys(keys)
    const assets = await db.pronunciationAsset.findMany({ where: { key: { in: keys } }, select: { key: true, status: true } })
    const pending = assets.filter((a) => !ready.has(a.key))
    return {
      ...base,
      ready: ready.size,
      missing: keys.length - ready.size,
      queued: pending.filter((a) => a.status === 'PENDING' || a.status === 'PROCESSING').length,
      failed: pending.filter((a) => a.status === 'FAILED').length,
      pausedReason: (await hasAuthFailure(db)) ? AUTH_HINT : null,
    }
  }

  /** Re-queues every variant without a valid file: new, failed, or READY whose MP3 was deleted. */
  async fillMissing(spanishTexts: string[]): Promise<number> {
    if (!this.synthesisEnabled) return 0
    const { db, clock } = this.deps
    const planned = this.plan(spanishTexts)
    const ready = await this.readyKeys(planned.map((p) => p.key))
    const missing = planned.filter((p) => !ready.has(p.key))
    const now = clock.now()
    await this.retryFailedJobs()
    const missingKeys = missing.map((p) => p.key)
    await db.pronunciationAsset.updateMany({
      where: { key: { in: missingKeys }, status: 'READY' },
      data: { status: 'PENDING', attempts: 0, nextAttemptAt: now, lastError: null, lockedUntil: null },
    })
    await enqueueRecordings(db, missing, now)
    this.deps.onJobsQueued()
    return db.pronunciationAsset.count({ where: { key: { in: missingKeys }, status: { in: ['PENDING', 'PROCESSING'] } } })
  }

  /** A playable file, or null (the client then falls back to the browser voice). Never synthesizes. */
  async playableFile(spanish: string, variant: AudioVariant): Promise<{ key: string; path: string } | null> {
    if (!areRecordingsServed(this.deps.tts)) return null
    const key = recordingKey(recordingSpec(this.deps.tts, spanish, variant))
    return (await this.deps.storage.exists(key)) ? { key, path: this.deps.storage.pathFor(key) } : null
  }

  /** Failed jobs (including the whole queue paused by an auth error) get a fresh set of attempts. */
  private async retryFailedJobs(): Promise<void> {
    await this.deps.db.pronunciationAsset.updateMany({
      where: { status: 'FAILED' },
      data: { status: 'PENDING', attempts: 0, nextAttemptAt: this.deps.clock.now(), lastError: null },
    })
  }

  private async readyKeys(keys: string[]): Promise<Set<string>> {
    const rows = await this.deps.db.pronunciationAsset.findMany({
      where: { key: { in: keys }, status: 'READY' },
      select: { key: true },
    })
    const checks = await Promise.all(rows.map(async (row) => ((await this.deps.storage.exists(row.key)) ? row.key : null)))
    return new Set(checks.filter((key): key is string => key !== null))
  }
}
