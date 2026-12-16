import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { ImportPreview, LessonDetail, SessionState } from '@hiszpanski/shared'
import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { createTestApp, createLesson, importText, migrateOnce, resetDb, SAMPLE_TXT, utf8, type TestApp } from '../support/test-app'

const AZURE_ENV = { AZURE_SPEECH_KEY: 'test-key-not-real', AZURE_SPEECH_REGION: 'westeurope' }
const apps: TestApp[] = []

async function newApp(env: Record<string, string> = AZURE_ENV, audioDir?: string): Promise<TestApp> {
  const app = await createTestApp({ env, ...(audioDir ? { audioDir } : {}) })
  apps.push(app)
  return app
}

async function mp3Files(app: TestApp): Promise<string[]> {
  return (await readdir(app.audioDir)).filter((f) => f.endsWith('.mp3'))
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

describe('pronunciation recordings with a mocked Azure', () => {
  test('four unique phrases → eight recordings; repeats cost zero additional calls', async () => {
    const app = await newApp()
    await resetDb(app.db)
    await createLesson(app)
    const preview = await app.json<ImportPreview>('POST', '/api/lessons/1/import/preview', utf8(SAMPLE_TXT))
    expect(preview.audio).toMatchObject({ willSynthesize: true, missingRecordings: 8 })
    expect(app.azure.calls).toHaveLength(0) // preview never synthesizes

    const result = await importText(app, 1, SAMPLE_TXT)
    expect(result.audioJobsQueued).toBe(8)
    await app.worker?.drain()
    expect(app.azure.calls).toHaveLength(8)
    expect(await mp3Files(app)).toHaveLength(8)
    for (const call of app.azure.calls) {
      expect(call.body).not.toContain('Dzień') // translations are never sent
      expect(call.body.match(/<voice /g)).toHaveLength(1)
      expect(call.body.match(/<prosody /g)).toHaveLength(1)
      expect(call.body).not.toContain('<break')
    }
    expect(app.azure.calls.filter((c) => c.body.includes('rate="0.85"'))).toHaveLength(4)

    // Re-import, a second translation of the same phrase, playback and restart: zero new calls.
    await importText(app, 1, SAMPLE_TXT)
    await createLesson(app)
    await importText(app, 2, 'Buenos días - Miłego dnia')
    await app.worker?.drain()
    const lesson = await app.json<LessonDetail>('GET', '/api/lessons/1')
    expect(lesson.audio).toMatchObject({ ready: 8, missing: 0 })
    for (const pair of lesson.pairs) {
      for (const variant of ['normal', 'slow']) {
        const response = await app.request('GET', `/api/audio/entries/${pair.entryId}/${variant}`)
        expect(response.status).toBe(200)
        expect(response.headers.get('content-type')).toBe('audio/mpeg')
      }
    }
    const restarted = await newApp(AZURE_ENV, app.audioDir)
    await restarted.json('POST', '/api/lessons/1/audio/fill')
    await restarted.worker?.drain()
    expect(app.azure.calls).toHaveLength(8)
    expect(restarted.azure.calls).toHaveLength(0)
  })

  test('deleting one MP3 and filling the gaps regenerates only that variant', async () => {
    const app = await newApp()
    await resetDb(app.db)
    await createLesson(app)
    await importText(app, 1, SAMPLE_TXT)
    await app.worker?.drain()
    const [victim] = await mp3Files(app)
    await rm(join(app.audioDir, victim as string))
    const lesson = await app.json<LessonDetail>('GET', '/api/lessons/1')
    expect(lesson.audio).toMatchObject({ ready: 7, missing: 1 })
    const fill = await app.json<{ queued: number }>('POST', '/api/lessons/1/audio/fill')
    expect(fill.queued).toBe(1)
    await app.worker?.drain()
    expect(app.azure.calls).toHaveLength(9)
    expect(await mp3Files(app)).toContain(victim as string)
  })

  test('parallel imports of the same phrases do not duplicate synthesis', async () => {
    const app = await newApp()
    await resetDb(app.db)
    await createLesson(app)
    await createLesson(app)
    await Promise.all([importText(app, 1, SAMPLE_TXT), importText(app, 2, SAMPLE_TXT), importText(app, 1, SAMPLE_TXT)])
    expect(await app.db.pronunciationAsset.count()).toBe(8)
    const other = await newApp(AZURE_ENV, app.audioDir)
    await Promise.all([app.worker?.drain(), other.worker?.drain()])
    expect(app.azure.calls.length + other.azure.calls.length).toBe(8)
  })

  test('401 pauses generation with a configuration hint and keeps the import', async () => {
    const app = await newApp()
    await resetDb(app.db)
    app.azure.enqueue(() => new Response('denied', { status: 401 }))
    await createLesson(app)
    await importText(app, 1, SAMPLE_TXT)
    await app.worker?.drain()
    // Jobs already in flight (concurrency 2) may finish; nothing new starts after the 401.
    expect(app.azure.calls.length).toBeLessThanOrEqual(2)
    expect(app.worker?.isPaused).toBe(true)
    const lesson = await app.json<LessonDetail>('GET', '/api/lessons/1')
    expect(lesson.pairCount).toBe(4)
    expect(lesson.audio.pausedReason).toContain('AZURE_SPEECH_KEY')
    // After fixing the key: fill missing resumes without re-importing.
    await app.json('POST', '/api/lessons/1/audio/fill')
    await app.worker?.drain()
    expect((await app.json<LessonDetail>('GET', '/api/lessons/1')).audio).toMatchObject({ ready: 8, missing: 0, pausedReason: null })
  })

  test('429 with Retry-After and 5xx are retried later; invalid audio is never marked ready', async () => {
    const app = await newApp()
    await resetDb(app.db)
    app.azure.enqueue(
      () => new Response('busy', { status: 429, headers: { 'Retry-After': '30' } }),
      () => new Response('<html>error</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    )
    await createLesson(app)
    await importText(app, 1, 'Hola - Cześć')
    await app.worker?.drain()
    let assets = await app.db.pronunciationAsset.findMany({ orderBy: { id: 'asc' } })
    const retrying = assets.find((a) => a.status === 'PENDING')
    expect(retrying?.lastError).toBe('HTTP 429')
    expect(retrying?.nextAttemptAt.getTime()).toBe(app.clock.now().getTime() + 30_000)
    expect(assets.find((a) => a.status === 'FAILED')?.lastError).toContain('not valid MP3')
    expect(await mp3Files(app)).toHaveLength(0)
    app.clock.advanceMs(31_000)
    await app.worker?.drain()
    assets = await app.db.pronunciationAsset.findMany()
    expect(assets.filter((a) => a.status === 'READY')).toHaveLength(1)
    expect(await mp3Files(app)).toHaveLength(1)
  })

  test('no key: no Azure calls, earlier files still served, browser fallback otherwise', async () => {
    const withKey = await newApp()
    await resetDb(withKey.db)
    await createLesson(withKey)
    await importText(withKey, 1, 'Hola - Cześć')
    await withKey.worker?.drain()
    const noKey = await newApp({ AZURE_SPEECH_REGION: 'westeurope' }, withKey.audioDir)
    expect(noKey.worker).toBeNull()
    await createLesson(noKey)
    const preview = await noKey.json<ImportPreview>('POST', '/api/lessons/2/import/preview', utf8('Adiós - Do widzenia'))
    expect(preview.audio.willSynthesize).toBe(false)
    const result = await importText(noKey, 2, 'Adiós - Do widzenia')
    expect(result.audioJobsQueued).toBe(0)
    const hola = await noKey.db.vocabularyEntry.findFirstOrThrow({ where: { spanish: 'Hola' } })
    const adios = await noKey.db.vocabularyEntry.findFirstOrThrow({ where: { spanish: 'Adiós' } })
    expect((await noKey.request('GET', `/api/audio/entries/${hola.id}/normal`)).status).toBe(200)
    const missing = await noKey.request('GET', `/api/audio/entries/${adios.id}/normal`)
    expect(missing.status).toBe(404)
    expect((await noKey.request('POST', '/api/lessons/2/audio/fill')).status).toBe(409)
    const config = await noKey.json<{ synthesisAvailable: boolean; browserFallback: boolean }>('GET', '/api/audio/config')
    expect(config).toMatchObject({ synthesisAvailable: false, browserFallback: true })
  })

  test('TTS_PROVIDER=browser and TTS_CACHE_ENABLED=false never synthesize or serve files', async () => {
    for (const env of [{ ...AZURE_ENV, TTS_PROVIDER: 'browser' }, { ...AZURE_ENV, TTS_CACHE_ENABLED: 'false' }]) {
      const app = await newApp(env)
      await resetDb(app.db)
      await createLesson(app)
      expect((await importText(app, 1, 'Hola - Cześć')).audioJobsQueued).toBe(0)
      const entry = await app.db.vocabularyEntry.findFirstOrThrow()
      expect((await app.request('GET', `/api/audio/entries/${entry.id}/slow`)).status).toBe(404)
      expect(app.worker).toBeNull()
    }
  })

  test('audio supports HTTP Range requests and rejects arbitrary paths', async () => {
    const app = await newApp()
    await resetDb(app.db)
    await createLesson(app)
    await importText(app, 1, 'Hola - Cześć')
    await app.worker?.drain()
    const entry = await app.db.vocabularyEntry.findFirstOrThrow()
    const partial = await app.request('GET', `/api/audio/entries/${entry.id}/normal`, undefined, { Range: 'bytes=0-99' })
    expect(partial.status).toBe(206)
    expect(partial.headers.get('content-range')).toBe('bytes 0-99/512')
    expect((await partial.arrayBuffer()).byteLength).toBe(100)
    expect((await app.request('GET', `/api/audio/entries/${entry.id}/fast`)).status).toBe(400)
    expect((await app.request('GET', '/api/audio/entries/..%2F..%2Fetc%2Fpasswd/normal')).status).toBe(400)
  })

  test('downloading SSML and studying never call Azure', async () => {
    const app = await newApp()
    await resetDb(app.db)
    await createLesson(app)
    await importText(app, 1, SAMPLE_TXT)
    await app.worker?.drain()
    const before = app.azure.calls.length
    expect((await app.request('GET', '/api/lessons/1/ssml')).status).toBe(200)
    expect((await app.request('GET', '/api/lessons/1/ssml?profile=custom')).status).toBe(200)
    await app.json<SessionState>('POST', '/api/lessons/1/learn')
    await app.worker?.drain()
    expect(app.azure.calls.length).toBe(before)
  })

  test('the Azure key never appears in API responses', async () => {
    const app = await newApp()
    await resetDb(app.db)
    const config = await app.request('GET', '/api/audio/config')
    expect(await config.text()).not.toContain('test-key-not-real')
  })
})
