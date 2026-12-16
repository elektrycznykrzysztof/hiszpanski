import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SessionState } from '@hiszpanski/shared'
import { createApp } from '../../src/app'
import type { AppContext } from '../../src/app-context'
import { loadConfig, type AppConfig } from '../../src/config'
import { AudioService } from '../../src/modules/audio/audio-service'
import { AudioStorage } from '../../src/modules/audio/audio-storage'
import { AudioWorker } from '../../src/modules/audio/audio-worker'
import { createAzureSynthesizer } from '../../src/modules/audio/azure-tts-client'
import { RECORDING_FORMAT } from '../../src/modules/audio/recording-spec'
import { FixedClock } from '../../src/platform/clock'
import { createDb, type Db } from '../../src/platform/db'
import { FakeAzure } from './fake-azure'

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://postgres@localhost:5433/hiszpanski_test'

let migrated = false

export function migrateOnce(): void {
  if (migrated) return
  const result = Bun.spawnSync(['bunx', 'prisma', 'migrate', 'deploy'], {
    cwd: join(import.meta.dir, '../..'),
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
  })
  if (result.exitCode !== 0) throw new Error(`migrate deploy failed: ${result.stderr.toString()}`)
  migrated = true
}

export async function resetDb(db: Db): Promise<void> {
  await db.$executeRawUnsafe(`TRUNCATE review_events, session_items, study_sessions, review_states, cards,
    lesson_entries, vocabulary_entries, lessons, pronunciation_assets, push_subscriptions RESTART IDENTITY CASCADE`)
  await db.$executeRawUnsafe(`UPDATE counters SET value = 0 WHERE name = 'lesson_number'`)
  await db.$executeRawUnsafe(`UPDATE settings SET time_zone = 'Europe/Warsaw', reminder_enabled = true, reminder_time = '19:00'`)
}

export interface TestAppOptions {
  env?: Record<string, string>
  clock?: FixedClock
  audioDir?: string
  db?: Db
}

export interface TestApp {
  ctx: AppContext
  db: Db
  clock: FixedClock
  azure: FakeAzure
  worker: AudioWorker | null
  storage: AudioStorage
  audioDir: string
  request(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Response>
  json<T>(method: string, path: string, body?: unknown): Promise<T>
  cleanup(): Promise<void>
}

const BASE_ENV = {
  DATABASE_URL: TEST_DATABASE_URL,
  TTS_PROVIDER: 'azure',
  AZURE_SPEECH_REGION: 'westeurope',
}

/** Builds the real Elysia app against the test database, a fake Azure endpoint and a temp audio dir. */
export async function createTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  const audioDir = options.audioDir ?? (await mkdtemp(join(tmpdir(), 'audio-test-')))
  const config: AppConfig = loadConfig({ ...BASE_ENV, TTS_STORAGE_PATH: audioDir, ...options.env })
  const db = options.db ?? createDb(config.databaseUrl)
  const clock = options.clock ?? new FixedClock(new Date('2026-03-02T09:00:00Z'))
  const storage = new AudioStorage(audioDir)
  await storage.init()
  const azure = new FakeAzure()
  const worker =
    config.tts.azureKey && config.tts.azureRegion && config.tts.provider === 'azure' && config.tts.cacheEnabled
      ? new AudioWorker({
          db,
          storage,
          clock,
          concurrency: 2,
          maxAttempts: config.tts.maxAttempts,
          synthesizer: createAzureSynthesizer({
            key: config.tts.azureKey,
            region: config.tts.azureRegion,
            endpoint: null,
            timeoutMs: 1000,
            format: RECORDING_FORMAT,
            fetch: azure.fetch,
          }),
        })
      : null
  const audio = new AudioService({ db, tts: config.tts, storage, clock, onJobsQueued: () => worker?.resume() })
  let seed = 1
  const random = () => {
    seed = (seed * 16807) % 2147483647
    return (seed - 1) / 2147483646
  }
  const ctx: AppContext = { config, db, clock, random, audio }
  const app = createApp(ctx)
  const request = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const init: RequestInit = { method, headers }
    if (body instanceof Uint8Array) {
      init.body = body
      init.headers = { 'Content-Type': 'application/octet-stream', ...headers }
    } else if (body !== undefined) {
      init.body = JSON.stringify(body)
      init.headers = { 'Content-Type': 'application/json', ...headers }
    }
    return app.handle(new Request(`http://localhost${path}`, init))
  }
  return {
    ctx,
    db,
    clock,
    azure,
    worker,
    storage,
    audioDir,
    request,
    async json<T>(method: string, path: string, body?: unknown): Promise<T> {
      const response = await request(method, path, body)
      if (!response.ok) throw new Error(`${method} ${path} → ${response.status}: ${await response.text()}`)
      return (await response.json()) as T
    },
    async cleanup() {
      if (!options.db) await db.$disconnect()
      if (!options.audioDir) await rm(audioDir, { recursive: true, force: true })
    },
  }
}

export const SAMPLE_TXT = [
  'Buenos días - Dzień dobry',
  '¿Cómo te llamas? - Jak masz na imię?',
  'Tengo veintitrés años. - Mam dwadzieścia trzy lata.',
  'Trabajo en un banco. - Pracuję w banku.',
].join('\n')

export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

/** Preview + commit of a TXT file, the same two calls the UI makes. */
export async function importText(app: TestApp, lesson: number, text: string) {
  const preview = await app.json<{ lines: { lineNumber: number; spanish: string; polish: string; status: string }[] }>(
    'POST',
    `/api/lessons/${lesson}/import/preview`,
    utf8(text),
  )
  const pairs = preview.lines
    .filter((l) => l.status === 'valid')
    .map((l) => ({ lineNumber: l.lineNumber, spanish: l.spanish, polish: l.polish }))
  if (pairs.length === 0) return { added: 0, skippedDuplicates: preview.lines.length, audioJobsQueued: 0, linkedFromOtherLessons: 0 }
  return app.json<{ added: number; skippedDuplicates: number; audioJobsQueued: number; linkedFromOtherLessons: number }>(
    'POST',
    `/api/lessons/${lesson}/import`,
    { pairs },
  )
}

export async function createLesson(app: TestApp, title: string | null = null): Promise<number> {
  const lesson = await app.json<{ number: number }>('POST', '/api/lessons', { title })
  return lesson.number
}

export interface AnswerPlan {
  answer?: string
  giveUp?: boolean
  quality?: 0 | 2 | 3 | 4 | 5
}

/** Checks and grades the current card through the HTTP API. */
export async function answerCurrent(app: TestApp, state: SessionState, plan: AnswerPlan): Promise<SessionState> {
  const item = state.current
  if (!item) throw new Error('No current card')
  const checked = await app.json<SessionState>('POST', `/api/sessions/${state.id}/items/${item.itemId}/check`, {
    expectedVersion: state.version,
    answer: plan.answer ?? '',
    giveUp: plan.giveUp ?? false,
  })
  const quality = plan.quality ?? checked.current?.checked?.suggestedQuality ?? 4
  return app.json<SessionState>('POST', `/api/sessions/${state.id}/items/${item.itemId}/grade`, {
    expectedVersion: checked.version,
    quality,
  })
}

/** The stored correct answer of the current card (read directly from the database). */
export async function expectedAnswer(app: TestApp, state: SessionState): Promise<string> {
  const card = await app.db.card.findUniqueOrThrow({ where: { id: state.current?.cardId }, include: { entry: true } })
  return card.direction === 'ES_PL' ? card.entry.polish : card.entry.spanish
}

/** Answers every remaining card correctly until the session leaves `stage` (or completes). */
export async function finishStage(app: TestApp, state: SessionState, stage: number): Promise<SessionState> {
  let current = state
  while (current.status === 'ACTIVE' && current.stage === stage && current.current) {
    current = await answerCurrent(app, current, { answer: await expectedAnswer(app, current) })
  }
  return current
}
