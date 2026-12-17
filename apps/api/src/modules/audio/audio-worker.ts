import type { Clock } from '../../platform/clock'
import type { Db } from '../../platform/db'
import {
  claimNextJob,
  markFailed,
  markRequestSent,
  markUncertain,
  pauseQueue,
  recoverExpiredJobs,
  scheduleRetry,
  storeRecording,
  type ClaimedJob,
} from './audio-repository'
import {
  SynthesisAuthError,
  SynthesisPermanentError,
  SynthesisRetryableError,
  SynthesisUncertainError,
  type SpeechSynthesizer,
} from './azure-tts-client'
import { looksLikeMp3 } from './mp3'
import { RECORDING_LANGUAGE, type RecordingSpec } from './recording-spec'
import { buildUtteranceSsml } from './utterance-ssml'

export interface AudioWorkerOptions {
  db: Db
  synthesizer: SpeechSynthesizer
  clock: Clock
  concurrency: number
  maxAttempts: number
  pollIntervalMs?: number
  logger?: Pick<Console, 'info' | 'warn' | 'error'>
}

export const AUTH_PAUSE_REASON =
  'Azure odrzucił klucz lub region. Popraw AZURE_SPEECH_KEY i AZURE_SPEECH_REGION, uruchom aplikację ponownie i kliknij „Wygeneruj brakujące nagrania”.'

const BASE_BACKOFF_MS = 2_000
const MAX_BACKOFF_MS = 5 * 60_000

export function retryDelayMs(attempt: number, retryAfterMs: number | null): number {
  const exponential = Math.min(BASE_BACKOFF_MS * 2 ** Math.max(0, attempt - 1), MAX_BACKOFF_MS)
  return Math.max(exponential, retryAfterMs ?? 0)
}

function specOf(job: ClaimedJob): RecordingSpec {
  return { provider: job.provider, language: RECORDING_LANGUAGE, voice: job.voice, rate: job.rate, format: job.format, text: job.text }
}

/**
 * Background synthesis inside the app process: jobs live in PostgreSQL, so no extra queue
 * service is needed and approved work resumes after a restart.
 */
export class AudioWorker {
  private running = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private active: Promise<void> | null = null

  constructor(private readonly options: AudioWorkerOptions) {}

  start(): void {
    this.running = true
    this.schedule(0)
  }

  async stop(): Promise<void> {
    this.running = false
    if (this.timer) clearTimeout(this.timer)
    await this.active
  }

  /** Called after the user approved generation. */
  wake(): void {
    if (this.running) this.schedule(0)
  }

  /** Processes jobs until none is due (or the queue pauses). Used by the polling loop and by tests. */
  async drain(): Promise<number> {
    await recoverExpiredJobs(this.options.db, this.options.clock.now())
    let processed = 0
    for (;;) {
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
    const { db, clock, synthesizer } = this.options
    const ssml = buildUtteranceSsml(specOf(job))
    await markRequestSent(db, job.id, clock.now())
    let audio: Uint8Array
    try {
      audio = await synthesizer.synthesize(ssml)
    } catch (error) {
      return this.handleFailure(job, error)
    }
    if (!looksLikeMp3(audio)) return markFailed(db, job.id, 'Odpowiedź nie jest poprawnym plikiem MP3')
    await storeRecording(db, job.id, job.text, audio, clock.now())
  }

  private async handleFailure(job: ClaimedJob, error: unknown): Promise<void> {
    const { db, logger, clock } = this.options
    const message = error instanceof Error ? error.message : 'unknown error'
    if (error instanceof SynthesisAuthError) {
      logger?.warn('[audio] queue paused: Azure rejected the credentials')
      return pauseQueue(db, job.id, AUTH_PAUSE_REASON, clock.now())
    }
    if (error instanceof SynthesisUncertainError) {
      logger?.warn(`[audio] recording ${job.id} needs checking: ${message}`)
      return markUncertain(db, job.id, message)
    }
    if (error instanceof SynthesisPermanentError || job.attempts >= this.options.maxAttempts) {
      logger?.warn(`[audio] recording ${job.id} failed: ${message}`)
      return markFailed(db, job.id, message)
    }
    const retryAfter = error instanceof SynthesisRetryableError ? error.retryAfterMs : null
    const retryAt = new Date(clock.now().getTime() + retryDelayMs(job.attempts, retryAfter))
    return scheduleRetry(db, job.id, retryAt, message)
  }
}
