import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { DataSummary, DeleteLessonsResult, LessonDetail, LessonSummary, SessionState } from '@hiszpanski/shared'
import { enqueueRecordings, storeRecording } from '../../src/modules/audio/audio-repository'
import { recordingKey, recordingSpec } from '../../src/modules/audio/recording-spec'
import { AULA_COURSE } from '../../src/modules/course/course-catalog'
import { loadCourseItems } from '../../src/modules/course/course-data'
import { importCourse } from '../../src/modules/course/course-import'
import { fakeMp3 } from '../support/fake-azure'
import { createLesson, createTestApp, finishStage, importText, migrateOnce, resetDb, type TestApp } from '../support/test-app'

let app: TestApp
const confirm = { confirm: true }

beforeAll(async () => {
  migrateOnce()
  app = await createTestApp()
})
beforeEach(() => resetDb(app.db))
afterAll(async () => {
  await resetDb(app.db)
  await app.cleanup()
})

async function queueRecording(text: string): Promise<number> {
  const spec = recordingSpec(app.ctx.config.tts, text)
  const key = recordingKey(spec)
  await enqueueRecordings(app.db, [{ key, spec }], app.clock.now())
  return (await app.db.pronunciationAsset.findUniqueOrThrow({ where: { key } })).id
}

async function learnAll(lesson: number): Promise<SessionState> {
  let session = await app.json<SessionState>('POST', `/api/lessons/${lesson}/learn`)
  for (const stage of [1, 2, 3]) session = await finishStage(app, session, stage)
  return session
}

/** Lesson 1: Hola, Perro. Lesson 2: Hola, Gato. */
async function twoLessons(): Promise<void> {
  await createLesson(app, 'Pierwsza')
  await createLesson(app, 'Druga')
  await importText(app, 1, 'Hola - Cześć\nPerro - Pies')
  await importText(app, 2, 'Hola - Cześć\nGato - Kot')
}

const introduced = (spanish: string) =>
  app.db.reviewState.count({ where: { introducedAt: { not: null }, card: { entry: { spanish } } } })

describe('clear progress', () => {
  test('removes sessions, answers and schedules; keeps lessons and words', async () => {
    await twoLessons()
    await learnAll(1)
    expect(await app.json<DataSummary>('GET', '/api/data')).toEqual({ lessons: 2, words: 3, startedCards: 4, answers: 4 })

    const after = await app.json<DataSummary>('DELETE', '/api/data/progress', confirm)
    expect(after).toEqual({ lessons: 2, words: 3, startedCards: 0, answers: 0 })
    expect(await app.db.studySession.count()).toBe(0)
    expect(await app.db.reviewState.count({ where: { dueDay: { not: null } } })).toBe(0)
    expect((await app.json<LessonDetail>('GET', '/api/lessons/1')).newCardCount).toBe(4)
    expect((await learnAll(1)).status).toBe('COMPLETED')
  })
})

describe('clear words', () => {
  test('empties every lesson, keeps lessons and finished recordings, cancels queued ones', async () => {
    await twoLessons()
    await learnAll(1)
    await storeRecording(app.db, await queueRecording('Hola'), 'Hola', fakeMp3(), app.clock.now())
    await queueRecording('Gato')

    const after = await app.json<DataSummary>('DELETE', '/api/data/words', confirm)
    expect(after).toEqual({ lessons: 2, words: 0, startedCards: 0, answers: 0 })
    expect(await app.db.card.count()).toBe(0)
    expect(await app.db.studySession.count()).toBe(0)
    expect(await app.db.pronunciationAsset.findMany({ select: { text: true } })).toEqual([{ text: 'Hola' }])

    await importText(app, 1, 'Hola - Cześć')
    const lesson = await app.json<LessonDetail>('GET', '/api/lessons/1')
    expect(lesson.pairs.map((p) => [p.spanish, p.audio])).toEqual([['Hola', 'ready']])
    expect(app.azure.calls).toHaveLength(0)
  })

  test('a course import fills the emptied course lessons again', async () => {
    const items = (await loadCourseItems(AULA_COURSE)).filter((i) => i.unit <= 1)
    await importCourse(app.db, AULA_COURSE, items)
    const before = await app.json<LessonSummary[]>('GET', '/api/lessons')
    await app.json('DELETE', '/api/data/words', confirm)
    await importCourse(app.db, AULA_COURSE, items)
    expect(await app.json<LessonSummary[]>('GET', '/api/lessons')).toEqual(before)
  })
})

describe('delete lessons', () => {
  test('removes the lesson and its own words; shared words keep their progress and history', async () => {
    await twoLessons()
    await learnAll(1)
    const result = await app.json<DeleteLessonsResult>('DELETE', '/api/data/lessons', { ...confirm, numbers: [1] })
    expect(result).toEqual({ lessons: 1, words: 1 })

    expect((await app.request('GET', '/api/lessons/1')).status).toBe(404)
    expect(await app.db.vocabularyEntry.count({ where: { spanish: 'Perro' } })).toBe(0)
    expect(await introduced('Hola')).toBe(2)
    expect(await app.db.reviewEvent.count()).toBe(2)
    const kept = await app.json<LessonDetail>('GET', '/api/lessons/2')
    expect(kept.pairs.map((p) => [p.spanish, p.sharedWith])).toEqual([['Hola', []], ['Gato', []]])
    expect(await createLesson(app, 'Nowa')).toBe(3)
  })

  test('removes several lessons at once and ignores numbers that are already gone', async () => {
    await twoLessons()
    const body = { ...confirm, numbers: [1, 2, 99] }
    expect(await app.json<DeleteLessonsResult>('DELETE', '/api/data/lessons', body)).toEqual({ lessons: 2, words: 3 })
    expect(await app.json<DeleteLessonsResult>('DELETE', '/api/data/lessons', body)).toEqual({ lessons: 0, words: 0 })
  })

  test('numbering starts at 1 again after all lessons are deleted, also for the course', async () => {
    const items = (await loadCourseItems(AULA_COURSE)).filter((i) => i.unit === 0)
    const numbers = async () => (await app.json<LessonSummary[]>('GET', '/api/lessons')).map((l) => l.number)
    await twoLessons()
    await importCourse(app.db, AULA_COURSE, items)
    expect(await numbers()).toEqual([1, 2, 3, 4, 5])
    await app.json('DELETE', '/api/data/lessons', { ...confirm, numbers: await numbers() })

    await importCourse(app.db, AULA_COURSE, items)
    expect(await numbers()).toEqual([1, 2, 3])
    await app.json('DELETE', '/api/data/lessons', { ...confirm, numbers: [1, 2, 3] })
    const created = await Promise.all(Array.from({ length: 5 }, () => createLesson(app)))
    expect(created.sort()).toEqual([1, 2, 3, 4, 5])
  })

  test('drops the lesson session and its questions from a running review', async () => {
    await twoLessons()
    await learnAll(1)
    await learnAll(2)
    app.clock.set(new Date('2026-03-20T09:00:00Z'))
    const { session } = await app.json<{ session: SessionState }>('POST', '/api/sessions/review')
    expect(session.progress.remaining).toBe(6)

    await app.json('DELETE', '/api/data/lessons', { ...confirm, numbers: [1] })
    const running = await app.json<SessionState>('GET', `/api/sessions/${session.id}`)
    expect(running.progress.remaining).toBe(4)
    expect(running.version).toBeGreaterThan(session.version)

    await app.json('DELETE', '/api/data/lessons', { ...confirm, numbers: [2] })
    expect((await app.json<SessionState>('GET', `/api/sessions/${session.id}`)).status).toBe('COMPLETED')
  })

  test('deleting a lesson that is being learned ends its session', async () => {
    await twoLessons()
    await app.json('POST', '/api/lessons/1/learn')
    await app.json('DELETE', '/api/data/lessons', { ...confirm, numbers: [1] })
    expect(await app.json<{ session: SessionState | null }>('GET', '/api/sessions/active')).toEqual({ session: null })
  })

  test('a word removed by hand from another lesson is paused, not deleted', async () => {
    await twoLessons()
    const second = await app.json<LessonDetail>('GET', '/api/lessons/2')
    await app.json('DELETE', `/api/lessons/2/items/${second.pairs[0]?.itemId}`, {})
    await app.json('DELETE', '/api/data/lessons', { ...confirm, numbers: [1] })
    const restored = await app.request('POST', `/api/lessons/2/items/${second.pairs[0]?.itemId}/restore`)
    expect(restored.status).toBe(200)
  })
})

test('nothing is removed without explicit consent', async () => {
  await twoLessons()
  for (const [path, body] of [
    ['progress', {}],
    ['words', { confirm: false }],
    ['lessons', { numbers: [1] }],
    ['lessons', { confirm: true, numbers: [] }],
  ] as const) {
    expect((await app.request('DELETE', `/api/data/${path}`, body)).status).toBe(400)
  }
  expect(await app.json<DataSummary>('GET', '/api/data')).toMatchObject({ lessons: 2, words: 3 })
})
