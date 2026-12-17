import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { SessionState } from '@hiszpanski/shared'
import { storeRecording, enqueueRecordings } from '../../src/modules/audio/audio-repository'
import { recordingKey, recordingSpec } from '../../src/modules/audio/recording-spec'
import { AULA_COURSE } from '../../src/modules/course/course-catalog'
import { loadCourseItems } from '../../src/modules/course/course-data'
import { importCourse } from '../../src/modules/course/course-import'
import { previewResetLearning, resetLearning } from '../../src/modules/maintenance/reset-learning'
import { fakeMp3 } from '../support/fake-azure'
import { createLesson, createTestApp, finishStage, importText, migrateOnce, resetDb, type TestApp } from '../support/test-app'

let app: TestApp

beforeAll(async () => {
  migrateOnce()
  app = await createTestApp()
  await resetDb(app.db)
})
afterAll(async () => {
  await resetDb(app.db)
  await app.cleanup()
})

describe('reset learning', () => {
  test('removes own lessons and all progress; keeps course lessons, vocabulary and recordings', async () => {
    await createLesson(app, 'Moja')
    await importText(app, 1, 'Hola - Cześć\nPerro raro - Dziwny pies')
    await importCourse(app.db, AULA_COURSE, (await loadCourseItems(AULA_COURSE)).filter((i) => i.unit <= 1))
    const spec = recordingSpec(app.ctx.config.tts, 'Perro raro')
    await enqueueRecordings(app.db, [{ key: recordingKey(spec), spec }], app.clock.now())
    const asset = await app.db.pronunciationAsset.findFirstOrThrow()
    await storeRecording(app.db, asset.id, spec.text, fakeMp3(), app.clock.now())

    let session = await app.json<SessionState>('POST', '/api/lessons/1/learn')
    session = await finishStage(app, session, 1)
    const courseLinks = await app.db.lessonEntry.count({ where: { lesson: { sourceId: { not: null } } } })
    const courseLessons = await app.db.lesson.count({ where: { sourceId: { not: null } } })

    expect(await previewResetLearning(app.db)).toMatchObject({ ownLessons: 1, orphanEntries: 1, sessions: 1 })
    const summary = await resetLearning(app.db)
    expect(summary.reviewEvents).toBeGreaterThan(0)

    expect(await app.db.lesson.count({ where: { sourceId: null } })).toBe(0)
    expect(await app.db.lesson.count()).toBe(courseLessons)
    expect(await app.db.lessonEntry.count()).toBe(courseLinks)
    expect(await app.db.vocabularyEntry.count({ where: { spanish: 'Perro raro' } })).toBe(0)
    expect(await app.db.vocabularyEntry.count({ where: { spanish: 'Hola', polish: 'Cześć' } })).toBe(1) // also in Aula 0
    expect(await app.db.studySession.count()).toBe(0)
    expect(await app.db.reviewEvent.count()).toBe(0)
    expect(await app.db.reviewState.count({ where: { introducedAt: { not: null } } })).toBe(0)
    expect(await app.db.pronunciationAsset.count({ where: { status: 'READY' } })).toBe(1)
    expect(app.azure.calls).toHaveLength(0)
  })
})
