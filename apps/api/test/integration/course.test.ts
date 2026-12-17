import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { CourseImportResult, CourseOverview, LessonDetail, LessonSummary, SessionState } from '@hiszpanski/shared'
import { createLesson, createTestApp, finishStage, importText, migrateOnce, resetDb, type TestApp } from '../support/test-app'

let app: TestApp

beforeAll(async () => {
  migrateOnce()
  app = await createTestApp({ env: { AZURE_SPEECH_KEY: 'test-key-not-real', AZURE_SPEECH_REGION: 'westeurope' } })
  await resetDb(app.db)
})
afterAll(async () => {
  await resetDb(app.db)
  await app.cleanup()
})

describe('Aula course import', () => {
  test('creates units 0–9 next to existing lessons, keeps progress and never duplicates', async () => {
    await createLesson(app, 'Moja lekcja')
    await importText(app, 1, 'Hola - Cześć\nPerro - Pies')
    let session = await app.json<SessionState>('POST', '/api/lessons/1/learn')
    session = await finishStage(app, session, 1)

    const first = await app.json<CourseImportResult>('POST', '/api/courses/aula/import')
    expect(first.lessonsCreated).toBe(10)
    const lessons = await app.json<LessonSummary[]>('GET', '/api/lessons')
    expect(lessons).toHaveLength(11)
    expect(lessons[0]?.displayName).toBe('Lekcja 1 — Moja lekcja')
    expect(lessons.slice(1).map((l) => l.displayName)).toContain('Aula 0 — En el aula')
    expect(lessons.slice(1).map((l) => l.displayName)).toContain('Aula 9 — ¿Sabes conducir?')

    const entries = await app.db.vocabularyEntry.count()
    const links = await app.db.lessonEntry.count()
    const events = await app.db.reviewEvent.count()
    const second = await app.json<CourseImportResult>('POST', '/api/courses/aula/import')
    expect(second).toMatchObject({ lessonsCreated: 0, lessonsUpdated: 10, entriesCreated: 0, translationsUpdated: 0, speechTextsUpdated: 0 })
    expect(await app.db.lesson.count()).toBe(11)
    expect(await app.db.vocabularyEntry.count()).toBe(entries)
    expect(await app.db.lessonEntry.count()).toBe(links)
    expect(await app.db.reviewEvent.count()).toBe(events)
    expect((await app.json<SessionState>('GET', `/api/sessions/${session.id}`)).id).toBe(session.id)

    const aula3 = lessons.find((l) => l.source?.unit === 3) as LessonSummary
    const detail = await app.json<LessonDetail>('GET', `/api/lessons/${aula3.number}`)
    expect(detail.pairs.every((p) => p.sourcePage !== null && p.sourcePage >= 42 && p.sourcePage <= 55)).toBe(true)
    expect(detail.audio.generationAllowed).toBe(true)
    expect(app.azure.calls).toHaveLength(0)
  })

  test('the summary before synthesis counts shared texts once for the whole course', async () => {
    const overview = await app.json<CourseOverview>('GET', '/api/courses/aula')
    expect(overview.imported).toBe(true)
    expect(overview.lessons).toHaveLength(10)
    const sumOfLessons = overview.lessons.reduce((s, l) => s + l.utterances, 0)
    expect(overview.total.utterances).toBeLessThan(sumOfLessons)
    expect(overview.total.pairs).toBe(overview.lessons.reduce((s, l) => s + l.pairs, 0))
    expect(overview.total.missingCharacters).toBeGreaterThan(0)
    expect(overview).toMatchObject({ voice: 'es-ES-AlvaroNeural', format: 'audio-24khz-48kbitrate-mono-mp3' })
    expect(app.azure.calls).toHaveLength(0)
  })
})
