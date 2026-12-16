import type { Clock } from '../../platform/clock'
import type { Db } from '../../platform/db'
import { AUTH_ERROR_PREFIX, claimNextJob, markFailed, markReady, scheduleRetry, type ClaimedJob } from './audio-jobs'
import type { AudioStorage } from './audio-storage'
import {
  SynthesisAuthError,
  SynthesisPermanentError,
  SynthesisRetryableError,
  type SpeechSynthesizer,
} from './azure-tts-client'
import type { RecordingSpec } from './recording-spec'
import { buildUtteranceSsml } from './utterance-ssml'

export interface AudioWorkerOptions {
  db: Db
  storage: AudioStorage
  synthesizer: SpeechSynthesizer
  clock: Clock
  concurrency: number
  maxAttempts: number
  pollIntervalMs?: number
  logger?: Pick<Console, 'info' | 'warn' | 'error'>
}

const BASE_BACKOFF_MS = 2_000
const MAX_BACKOFF_MS = 5 * 60_000

export function retryDelayMs(attempt: number, retryAfterMs: number | null): number {
  const exponential = Math.min(BASE_BACKOFF_MS * 2 ** Math.max(0, attempt - 1), MAX_BACKOFF_MS)
  return Math.max(exponential, retryAfterMs ?? 0)
}

function specOf(job: ClaimedJob): RecordingSpec {
  return {
    provider: job.provider,
    language: 'es-ES',
    voice: job.voice,
    rate: job.rate,
    format: job.format,
    variant: job.variant === 'slow' ? 'slow' : 'normal',
    text: job.text,
  }
}

/**
 * Background synthesis inside the app process: jobs live in PostgreSQL, so no extra queue
 * service is needed and unfinished work resumes after a restart.
 */
export class AudioWorker {
  private running = false
  private paused = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private active: Promise<void> | null = null

  constructor(private readonly options: AudioWorkerOptions) {}

  get isPaused(): boolean {
    return this.paused
  }

  start(): void {
    this.running = true
    this.schedule(0)
  }

  async stop(): Promise<void> {
    this.running = false
    if (this.timer) clearTimeout(this.timer)
    await this.active
  }

  /** Called after the user asks to fill missing recordings (e.g. after fixing the key). */
  resume(): void {
    this.paused = false
    if (this.running) this.schedule(0)
  }

  /** Processes jobs until none is due. Used by the polling loop and by tests. */
  async drain(): Promise<number> {
    let processed = 0
    while (!this.paused) {
      const batch = await this.claimBatch()
      if (batch.length === 0) break
      await Promise.all(batch.map((job) => this.process(job)))
      processed += batch.length
    }
    return processed
  }

  private schedule(delayMs: number): void {
    if (!this.running) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.active = this.drain()
        .then(() => undefined)
        .catch((error: unknown) => this.options.logger?.error('[audio] worker error', error))
        .finally(() => this.schedule(this.options.pollIntervalMs ?? 3_000))
    }, delayMs)
  }

  private async claimBatch(): Promise<ClaimedJob[]> {
    const jobs: ClaimedJob[] = []
    for (let i = 0; i < this.options.concurrency; i++) {
      const job = await claimNextJob(this.options.db, this.options.clock.now())
      if (!job) break
      jobs.push(job)
    }
    return jobs
  }

  private async process(job: ClaimedJob): Promise<void> {
    const { db, storage } = this.options
    try {
      const existing = await storage.size(job.key)
      if (existing !== null) return await markReady(db, job.id, existing)
      const audio = await this.options.synthesizer.synthesize(buildUtteranceSsml(specOf(job)))
      await storage.write(job.key, audio)
      await markReady(db, job.id, audio.byteLength)
    } catch (error) {
      await this.handleFailure(job, error)
    }
  }

  private async handleFailure(job: ClaimedJob, error: unknown): Promise<void> {
    const { db, logger } = this.options
    const message = error instanceof Error ? error.message : 'unknown error'
    if (error instanceof SynthesisAuthError) {
      this.paused = true
      logger?.warn('[audio] synthesis paused: Azure rejected the credentials')
      return markFailed(db, job.id, `${AUTH_ERROR_PREFIX} ${message}`)
    }
    if (error instanceof SynthesisPermanentError || job.attempts >= this.options.maxAttempts) {
      logger?.warn(`[audio] recording ${job.key} failed: ${message}`)
      return markFailed(db, job.id, message)
    }
    const retryAfter = error instanceof SynthesisRetryableError ? error.retryAfterMs : null
    const retryAt = new Date(this.options.clock.now().getTime() + retryDelayMs(job.attempts, retryAfter))
    return scheduleRetry(db, job.id, retryAt, message)
  }
}
