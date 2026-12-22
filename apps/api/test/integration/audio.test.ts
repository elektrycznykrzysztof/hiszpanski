import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { CourseOverview, GenerateAudioResult, ImportPreview, LessonDetail } from '@hiszpanski/shared'
import { AULA_SOURCE_ID } from '@hiszpanski/shared'
import { readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { claimNextJob, markRequestSent } from '../../src/modules/audio/audio-repository'
import { legacyFileKey } from '../../src/modules/audio/recording-spec'
import type { CourseDefinition } from '../../src/modules/course/course-catalog'
import type { CourseItem } from '../../src/modules/course/course-data'
import { importCourse } from '../../src/modules/course/course-import'
import { connectionRefused, fakeMp3, hangUntilAborted, mp3Reply } from '../support/fake-azure'
import { createLesson, createTestApp, importText, migrateOnce, resetDb, utf8, type TestApp } from '../support/test-app'

const AZURE_ENV = { AZURE_SPEECH_KEY: 'test-key-not-real', AZURE_SPEECH_REGION: 'westeurope' }
const NO_KEY_ENV = { AZURE_SPEECH_REGION: 'westeurope' }
const CONFIRM = { confirmCost: true }
const apps: TestApp[] = []

/** Two-lesson course: "Hola" is shared (with different translations), so 6 pairs need 5 recordings. */
const MINI_COURSE: CourseDefinition = {
  sourceId: AULA_SOURCE_ID,
  title: 'Mini',
  units: [
    { unit: 0, title: 'En el aula', firstPage: 10, lastPage: 13 },
    { unit: 1, title: 'Nosotros y nosotras', firstPage: 14, lastPage: 27 },
  ],
  dataFile: '',
}

function item(unit: number, position: number, spanish: string, polish: string, speechText = spanish): CourseItem {
  return { unit, page: unit === 0 ? 10 : 14, position, spanish, polish, speechText, needsReview: false }
}

function miniItems(overrides: Partial<Record<string, string>> = {}): CourseItem[] {
  return [
    item(0, 1, 'Hola', 'Cześć'),
    item(0, 2, 'Buenos días', 'Dzień dobry'),
    item(0, 3, '¿Qué tal?', overrides.queTal ?? 'Co słychać?'),
    item(1, 1, 'Hola', 'Siema'),
    item(1, 2, 'Adiós', 'Do widzenia'),
    item(1, 3, 'Tom & Jerry', 'Tom i Jerry', overrides.tomSpeech ?? 'Tom & Jerry'),
  ]
}

async function newApp(env: Record<string, string> = AZURE_ENV, audioDir?: string): Promise<TestApp> {
  const app = await createTestApp({ env, ...(audioDir ? { audioDir } : {}) })
  apps.push(app)
  return app
}

async function freshCourseApp(): Promise<TestApp> {
  const app = await newApp()
  await resetDb(app.db)
  await importCourse(app.db, MINI_COURSE, miniItems())
  return app
}

async function generateCourse(app: TestApp): Promise<GenerateAudioResult> {
  return app.json<GenerateAudioResult>('POST', '/api/courses/aula/audio/generate', CONFIRM)
}

async function readyBlobs(app: TestApp) {
  return app.db.pronunciationAsset.findMany({ where: { status: 'READY', audio: { not: null } } })
}

async function linkedEntries(app: TestApp): Promise<number> {
  return app.db.vocabularyEntry.count({ where: { audioAsset: { status: 'READY' } } })
}

beforeAll(() => migrateOnce())
afterEach(async () => {
  while (apps.length) await apps.pop()?.cleanup()
})
afterAll(async () => {
  const app = await createTestApp()
  await resetDb(app.db)
  await app.cleanup()
})

describe('course recordings with a mocked Azure', () => {
  test('2 lessons × 3 texts with one shared: 5 syntheses, 5 MP3s in the database, 6 links', async () => {
    const app = await freshCourseApp()
    const before = await app.json<CourseOverview>('GET', '/api/courses/aula')
    expect(before.lessons.map((l) => l.displayName).slice(0, 2)).toEqual(['Aula 0 — En el aula', 'Aula 1 — Nosotros y nosotras'])
    expect(before.lessons[0]).toMatchObject({ pairs: 3, utterances: 3, missing: 3 })
    expect(before.total).toMatchObject({ pairs: 6, utterances: 5, missing: 5, ready: 0, reusedPairs: 1 })
    expect(before.total.missingCharacters).toBe('Hola'.length + 'Buenos días'.length + '¿Qué tal?'.length + 'Adiós'.length + 'Tom & Jerry'.length)
    expect(app.azure.calls).toHaveLength(0) // the summary never synthesizes

    expect((await app.request('POST', '/api/courses/aula/audio/generate', { confirmCost: false })).status).toBe(400)
    expect(app.azure.calls).toHaveLength(0)

    expect(await generateCourse(app)).toEqual({ queued: 5, reused: 0 })
    await app.worker?.drain()
    expect(app.azure.calls).toHaveLength(5)
    expect(await readyBlobs(app)).toHaveLength(5)
    expect(await linkedEntries(app)).toBe(6)
    for (const call of app.azure.calls) {
      expect(call.body).toContain('<voice name="es-ES-AlvaroNeural"><prosody rate="1.0">')
      expect(call.body).not.toMatch(/Cześć|Siema|Dzień|słychać|widzenia/u) // translations are never sent
      expect(call.headers['x-microsoft-outputformat']).toBe('audio-24khz-48kbitrate-mono-mp3')
    }
    expect(app.azure.calls.some((c) => c.body.includes('Tom &amp; Jerry'))).toBe(true)
    const after = await app.json<CourseOverview>('GET', '/api/courses/aula')
    expect(after.total).toMatchObject({ utterances: 5, ready: 5, missing: 0, missingCharacters: 0 })
  })

  test('re-import, repeated generation, playback, translation change and restart cost zero calls', async () => {
    const app = await freshCourseApp()
    await generateCourse(app)
    await app.worker?.drain()
    expect(app.azure.calls).toHaveLength(5)

    await importCourse(app.db, MINI_COURSE, miniItems())
    await generateCourse(app)
    await app.json('POST', '/api/lessons/1/audio/generate', CONFIRM)
    await app.worker?.drain()

    const lesson = await app.json<LessonDetail>('GET', '/api/lessons/1')
    for (const pair of lesson.pairs) {
      const response = await app.request('GET', `/api/audio/entries/${pair.entryId}`)
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toBe('audio/mpeg')
      expect((await response.arrayBuffer()).byteLength).toBe(512)
    }

    const changed = await importCourse(app.db, MINI_COURSE, miniItems({ queTal: 'Jak leci?' }))
    expect(changed).toMatchObject({ translationsUpdated: 1, entriesCreated: 0, lessonsCreated: 0 })
    await generateCourse(app)
    await app.worker?.drain()

    const restarted = await newApp()
    await restarted.json('POST', '/api/courses/aula/audio/generate', CONFIRM)
    await restarted.worker?.drain()
    expect(app.azure.calls).toHaveLength(5)
    expect(restarted.azure.calls).toHaveLength(0)
    expect(await app.db.lesson.count()).toBe(2)
    expect(await linkedEntries(app)).toBe(6)
  })

  test('refilling one deleted recording performs exactly one synthesis', async () => {
    const app = await freshCourseApp()
    await generateCourse(app)
    await app.worker?.drain()
    const victim = await app.db.pronunciationAsset.findFirstOrThrow({ where: { text: 'Adiós' } })
    await app.db.pronunciationAsset.delete({ where: { id: victim.id } })
    expect((await app.json<LessonDetail>('GET', '/api/lessons/2')).audio).toMatchObject({ ready: 2, missing: 1 })
    expect(await generateCourse(app)).toMatchObject({ queued: 1 })
    await app.worker?.drain()
    expect(app.azure.calls).toHaveLength(6)
    expect(app.azure.calls.at(-1)?.body).toContain('>Adiós<')
  })

  test('a changed speech text fills in only that utterance', async () => {
    const app = await freshCourseApp()
    await generateCourse(app)
    await app.worker?.drain()
    const result = await importCourse(app.db, MINI_COURSE, miniItems({ tomSpeech: 'Tom y Jerry' }))
    expect(result.speechTextsUpdated).toBe(1)
    await generateCourse(app)
    await app.worker?.drain()
    expect(app.azure.calls).toHaveLength(6)
    expect(app.azure.calls.at(-1)?.body).toContain('>Tom y Jerry<')
  })

  test('concurrent generation requests and two workers never duplicate a synthesis', async () => {
    const app = await freshCourseApp()
    const other = await newApp()
    await Promise.all([
      generateCourse(app),
      generateCourse(other),
      app.json('POST', '/api/lessons/1/audio/generate', CONFIRM),
      other.json('POST', '/api/lessons/2/audio/generate', CONFIRM),
    ])
    expect(await app.db.pronunciationAsset.count()).toBe(5)
    await Promise.all([app.worker?.drain(), other.worker?.drain()])
    expect(app.azure.calls.length + other.azure.calls.length).toBe(5)
    expect(await readyBlobs(app)).toHaveLength(5)
  })
})

describe('failures and interruptions', () => {
  test('a timeout after sending is "do sprawdzenia" and is resent only after explicit consent', async () => {
    const app = await freshCourseApp()
    app.azure.enqueue(hangUntilAborted)
    await generateCourse(app)
    await app.worker?.drain()
    expect(app.azure.calls).toHaveLength(5)
    const uncertain = await app.db.pronunciationAsset.findMany({ where: { status: 'UNCERTAIN' } })
    expect(uncertain).toHaveLength(1)
    const overview = await app.json<CourseOverview>('GET', '/api/courses/aula')
    expect(overview.total).toMatchObject({ ready: 4, uncertain: 1 })

    await generateCourse(app) // a normal generate never resends an uncertain text
    await app.worker?.drain()
    expect(app.azure.calls).toHaveLength(5)

    expect((await app.request('POST', '/api/courses/aula/audio/retry-uncertain', { acceptRepeatCost: false })).status).toBe(400)
    expect(await app.json('POST', '/api/courses/aula/audio/retry-uncertain', { acceptRepeatCost: true })).toMatchObject({ queued: 1 })
    await app.worker?.drain()
    expect(app.azure.calls).toHaveLength(6)
    expect(await readyBlobs(app)).toHaveLength(5)
  })

  test('crash mid-synthesis: a sent request becomes uncertain, an unsent one is simply retried', async () => {
    const app = await freshCourseApp()
    await generateCourse(app)
    const sent = await claimNextJob(app.db, app.clock.now())
    const unsent = await claimNextJob(app.db, app.clock.now())
    await markRequestSent(app.db, sent?.id as number, app.clock.now())
    // The process dies here. After a restart the locks expire.
    app.clock.advanceMs(3 * 60_000)
    const restarted = await newApp()
    restarted.clock.set(app.clock.now())
    await restarted.worker?.drain()
    expect(restarted.azure.calls).toHaveLength(4)
    expect((await app.db.pronunciationAsset.findUniqueOrThrow({ where: { id: sent?.id } })).status).toBe('UNCERTAIN')
    expect((await app.db.pronunciationAsset.findUniqueOrThrow({ where: { id: unsent?.id } })).status).toBe('READY')
  })

  test('a refused connection was never sent and is retried automatically', async () => {
    const app = await freshCourseApp()
    app.azure.enqueue(connectionRefused)
    await generateCourse(app)
    await app.worker?.drain()
    expect(await app.db.pronunciationAsset.count({ where: { status: 'PENDING' } })).toBe(1)
    app.clock.advanceMs(10_000)
    await app.worker?.drain()
    expect(await readyBlobs(app)).toHaveLength(5)
  })

  test('401 pauses the queue with a hint; jobs stay queued and resume after a new approval', async () => {
    const app = await freshCourseApp()
    app.azure.enqueue(() => new Response('denied', { status: 401 }))
    await generateCourse(app)
    await app.worker?.drain()
    // Jobs already in flight (concurrency 2) may finish; nothing new starts after the 401.
    expect(app.azure.calls.length).toBeLessThanOrEqual(2)
    const overview = await app.json<CourseOverview>('GET', '/api/courses/aula')
    expect(overview.pausedReason).toContain('AZURE_SPEECH_KEY')
    expect(await app.db.pronunciationAsset.count({ where: { status: { in: ['FAILED', 'UNCERTAIN'] } } })).toBe(0)
    await app.worker?.drain()
    expect(app.azure.calls.length).toBeLessThanOrEqual(2)
    await generateCourse(app)
    await app.worker?.drain()
    expect((await app.json<CourseOverview>('GET', '/api/courses/aula')).total).toMatchObject({ ready: 5, missing: 0 })
    expect((await app.json<CourseOverview>('GET', '/api/courses/aula')).pausedReason).toBeNull()
  })

  test('429 honours Retry-After; 5xx gives up after max attempts; invalid audio is never READY', async () => {
    const app = await newApp({ ...AZURE_ENV, TTS_MAX_ATTEMPTS: '2' })
    await resetDb(app.db)
    await importCourse(app.db, MINI_COURSE, [item(0, 1, 'Hola', 'Cześć'), item(0, 2, 'Adiós', 'Pa'), item(0, 3, 'Sí', 'Tak')])
    app.azure.enqueue(
      () => new Response('busy', { status: 429, headers: { 'Retry-After': '30' } }),
      () => new Response('<html>error</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
      () => new Response('oops', { status: 503 }),
    )
    await generateCourse(app)
    await app.worker?.drain()
    const retrying = await app.db.pronunciationAsset.findFirstOrThrow({ where: { lastError: 'HTTP 429' } })
    expect(retrying.status).toBe('PENDING')
    expect(retrying.nextAttemptAt.getTime()).toBe(app.clock.now().getTime() + 30_000)
    const invalid = await app.db.pronunciationAsset.findFirstOrThrow({ where: { lastError: { contains: 'not valid MP3' } } })
    expect(invalid).toMatchObject({ status: 'FAILED', audio: null })
    app.azure.enqueue(() => new Response('oops', { status: 503 }))
    app.clock.advanceMs(31_000)
    await app.worker?.drain()
    const statuses = (await app.db.pronunciationAsset.findMany()).map((a) => a.status).sort()
    expect(statuses).toEqual(['FAILED', 'FAILED', 'READY'])
    expect(app.azure.calls).toHaveLength(5)
  })
})

describe('playback, legacy files and isolation from Azure', () => {
  test('stored recordings play without Azure; missing ones report their state', async () => {
    const withKey = await freshCourseApp()
    withKey.azure.enqueue(mp3Reply())
    await withKey.json('POST', '/api/lessons/1/audio/generate', CONFIRM)
    await withKey.worker?.drain()
    const noKey = await newApp(NO_KEY_ENV)
    expect(noKey.worker).toBeNull()
    const lesson1 = await noKey.json<LessonDetail>('GET', '/api/lessons/1')
    const lesson2 = await noKey.json<LessonDetail>('GET', '/api/lessons/2')
    expect(lesson1.audio).toMatchObject({ ready: 3, synthesisAvailable: false })
    const hola = lesson1.pairs[0]?.entryId as number
    const partial = await noKey.request('GET', `/api/audio/entries/${hola}`, undefined, { Range: 'bytes=0-99' })
    expect(partial.status).toBe(206)
    expect(partial.headers.get('content-range')).toBe('bytes 0-99/512')
    const adios = lesson2.pairs.find((p) => p.spanish === 'Adiós')?.entryId as number
    const missing = await noKey.request('GET', `/api/audio/entries/${adios}`)
    expect(missing.status).toBe(404)
    expect(await missing.json()).toMatchObject({ error: { code: 'audio_unavailable', details: { state: 'missing' } } })
    expect((await noKey.request('POST', '/api/courses/aula/audio/generate', CONFIRM)).status).toBe(409)
    expect((await noKey.request('GET', '/api/audio/entries/..%2Fetc')).status).toBe(400)
    expect(noKey.azure.calls).toHaveLength(0)
  })

  test('MP3 files of the previous version are imported without synthesis and left in place', async () => {
    const app = await freshCourseApp()
    const file = join(app.audioDir, `${legacyFileKey(app.ctx.config.tts, 'Buenos días')}.mp3`)
    await writeFile(file, fakeMp3(42))
    expect(await generateCourse(app)).toMatchObject({ queued: 4, reused: 2 }) // 1 recording imported, 1 entry linked
    await app.worker?.drain()
    expect(app.azure.calls).toHaveLength(4)
    expect(app.azure.calls.some((c) => c.body.includes('Buenos días'))).toBe(false)
    expect(await readdir(app.audioDir)).toContain(file.split('/').at(-1) as string)
  })

  test("TXT import, previews and SSML never synthesize; imported pairs are recorded only after approval", async () => {
    const app = await newApp()
    await resetDb(app.db)
    await createLesson(app)
    const preview = await app.json<ImportPreview>('POST', '/api/lessons/1/import/preview', utf8('Hola - Cześć'))
    expect(preview.audio).toEqual({ uniqueTexts: 1, readyRecordings: 0 })
    await importText(app, 1, 'Hola - Cześć\nAdiós - Do widzenia')
    expect((await app.request('POST', '/api/lessons/1/audio/generate', { confirmCost: false })).status).toBe(400)
    expect((await app.request('GET', '/api/lessons/1/ssml?profile=azure')).status).toBe(200)
    await app.worker?.drain()
    expect(app.azure.calls).toHaveLength(0)

    // A course recording of the same text is reused by the user's lesson for free.
    await importCourse(app.db, MINI_COURSE, miniItems())
    await generateCourse(app)
    await app.worker?.drain()
    const own = await app.db.vocabularyEntry.findFirstOrThrow({ where: { spanish: 'Hola', polish: 'Cześć' } })
    expect((await app.request('GET', `/api/audio/entries/${own.id}`)).status).toBe(200)
    expect(app.azure.calls).toHaveLength(5)

    await importText(app, 1, 'el pez - ryba')
    expect(await app.json('POST', '/api/lessons/1/audio/generate', CONFIRM)).toMatchObject({ queued: 1 })
    await app.worker?.drain()
    expect(app.azure.calls).toHaveLength(6)
    expect((await app.json<LessonDetail>('GET', '/api/lessons/1')).audio).toMatchObject({ ready: 3, missing: 0 })
  })

  test('a database backup restored elsewhere plays every recording without Azure', async () => {
    const app = await freshCourseApp()
    await generateCourse(app)
    await app.worker?.drain()
    const source = new URL(process.env.TEST_DATABASE_URL ?? 'postgresql://postgres@localhost:5433/hiszpanski_test')
    const target = new URL(source)
    target.pathname = '/hiszpanski_restore_test'
    const admin = new URL(source)
    admin.pathname = '/postgres'
    const run = (cmd: string[]) => {
      const result = Bun.spawnSync(cmd)
      if (result.exitCode !== 0) throw new Error(`${cmd[0]} failed: ${result.stderr.toString()}`)
      return result.stdout
    }
    run(['psql', admin.toString(), '-qc', 'DROP DATABASE IF EXISTS hiszpanski_restore_test'])
    run(['psql', admin.toString(), '-qc', 'CREATE DATABASE hiszpanski_restore_test'])
    const dump = run(['pg_dump', '--format=custom', source.toString()])
    const restore = Bun.spawnSync(['pg_restore', '--no-owner', '-d', target.toString()], { stdin: dump })
    expect(restore.exitCode).toBe(0)

    const restored = await createTestApp({ env: { ...AZURE_ENV, DATABASE_URL: target.toString() } })
    apps.push(restored)
    const lesson = await restored.json<LessonDetail>('GET', '/api/lessons/2')
    for (const pair of lesson.pairs) expect((await restored.request('GET', `/api/audio/entries/${pair.entryId}`)).status).toBe(200)
    await restored.json('POST', '/api/courses/aula/audio/generate', CONFIRM)
    await restored.worker?.drain()
    expect(restored.azure.calls).toHaveLength(0)
    await restored.db.$disconnect()
    run(['psql', admin.toString(), '-qc', 'DROP DATABASE hiszpanski_restore_test'])
  })
})
