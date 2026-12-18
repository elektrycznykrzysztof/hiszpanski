import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { CourseImportResult, CourseOverview, LessonDetail, LessonSummary, SessionState } from '@hiszpanski/shared'
import { AULA_COURSE, type CourseDefinition } from '../../src/modules/course/course-catalog'
import { loadCourseItems, type CourseItem } from '../../src/modules/course/course-data'
import { importCourse } from '../../src/modules/course/course-import'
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
    expect(first.lessonsCreated).toBe(44)
    const lessons = await app.json<LessonSummary[]>('GET', '/api/lessons')
    expect(lessons).toHaveLength(45)
    expect(lessons[0]?.displayName).toBe('Lekcja 1 — Moja lekcja')
    expect(lessons[1]?.displayName).toBe('Aula 0 — En el aula (1/3)')
    expect(lessons.map((l) => l.displayName)).toContain('Aula 1 — Nosotros y nosotras (7/7)')
    expect(lessons.at(-1)?.displayName).toBe('Aula 9 — ¿Sabes conducir? (5/5)')
    const course = lessons.slice(1)
    expect(course.every((l) => l.pairCount > 0 && l.pairCount <= 25)).toBe(true)
    expect(course.reduce((sum, l) => sum + l.pairCount, 0)).toBe(first.pairs)

    const entries = await app.db.vocabularyEntry.count()
    const links = await app.db.lessonEntry.count()
    const events = await app.db.reviewEvent.count()
    const second = await app.json<CourseImportResult>('POST', '/api/courses/aula/import')
    expect(second).toMatchObject({ lessonsCreated: 0, lessonsUpdated: 44, entriesCreated: 0, translationsUpdated: 0, speechTextsUpdated: 0 })
    expect(await app.db.lesson.count()).toBe(45)
    expect(await app.db.vocabularyEntry.count()).toBe(entries)
    expect(await app.db.lessonEntry.count()).toBe(links)
    expect(await app.db.reviewEvent.count()).toBe(events)
    expect((await app.json<SessionState>('GET', `/api/sessions/${session.id}`)).id).toBe(session.id)

    const aula3 = lessons.find((l) => l.source?.unit === 3 && l.source.part === 2) as LessonSummary
    const detail = await app.json<LessonDetail>('GET', `/api/lessons/${aula3.number}`)
    expect(detail.pairs.every((p) => p.sourcePage !== null && p.sourcePage >= 42 && p.sourcePage <= 55)).toBe(true)
    expect(detail.audio.generationAllowed).toBe(true)
    expect(app.azure.calls).toHaveLength(0)
  })

  test('the summary before synthesis counts shared texts once for the whole course', async () => {
    const overview = await app.json<CourseOverview>('GET', '/api/courses/aula')
    expect(overview.imported).toBe(true)
    expect(overview.lessons).toHaveLength(44)
    expect(overview.lessons.every((l) => l.pairs <= 25)).toBe(true)
    const sumOfLessons = overview.lessons.reduce((s, l) => s + l.utterances, 0)
    expect(overview.total.utterances).toBeLessThan(sumOfLessons)
    expect(overview.total.pairs).toBe(overview.lessons.reduce((s, l) => s + l.pairs, 0))
    expect(overview.total.missingCharacters).toBeGreaterThan(0)
    expect(overview).toMatchObject({ voice: 'es-ES-AlvaroNeural', format: 'audio-24khz-48kbitrate-mono-mp3' })
    expect(app.azure.calls).toHaveLength(0)
  })
})

describe('splitting a unit that was imported as one big lesson', () => {
  test('the old lesson becomes part 1; progress, entries and recordings stay', async () => {
    await resetDb(app.db)
    const items = (await loadCourseItems(AULA_COURSE)).filter((i) => i.unit === 1)
    const singleLesson: CourseDefinition = { ...AULA_COURSE, units: AULA_COURSE.units.filter((u) => u.unit === 1) }
    // Simulate the previous version: unit 1 as one lesson of 167 pairs.
    await app.db.lesson.create({ data: { number: 1, title: 'Nosotros y nosotras', sourceId: AULA_COURSE.sourceId, sourceUnit: 1, sourcePart: 1 } })
    await app.db.$executeRawUnsafe(`UPDATE counters SET value = 1 WHERE name = 'lesson_number'`)
    const old = await importCourseWithoutSplit(singleLesson, items)
    expect(old).toBe(167)
    let session = await app.json<SessionState>('POST', '/api/lessons/1/learn')
    session = await finishStage(app, session, 1)
    const events = await app.db.reviewEvent.count()
    const entries = await app.db.vocabularyEntry.count()

    const result = await importCourse(app.db, singleLesson, items)
    expect(result).toMatchObject({ lessonsCreated: 6, lessonsUpdated: 1, entriesCreated: 0, translationsUpdated: 0 })
    const parts = await app.db.lesson.findMany({ where: { sourceUnit: 1 }, orderBy: { sourcePart: 'asc' } })
    expect(parts.map((l) => l.sourcePart)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(parts[0]?.number).toBe(1)
    expect(parts[0]?.title).toBe('Nosotros y nosotras (1/7)')
    for (const lesson of parts) expect(await app.db.lessonEntry.count({ where: { lessonId: lesson.id } })).toBeLessThanOrEqual(25)
    expect(await app.db.lessonEntry.count()).toBe(167)
    expect(await app.db.vocabularyEntry.count()).toBe(entries)
    expect(await app.db.reviewEvent.count()).toBe(events)
    expect(app.azure.calls).toHaveLength(0)
  })
})

/** Links all items to the existing single lesson, the way version 2 did. */
async function importCourseWithoutSplit(course: CourseDefinition, items: CourseItem[]): Promise<number> {
  const lesson = await app.db.lesson.findFirstOrThrow({ where: { sourceId: course.sourceId } })
  await importCourse(app.db, { ...course, sourceId: 'scratch' }, items)
  const entries = await app.db.vocabularyEntry.findMany({ select: { id: true } })
  await app.db.lesson.deleteMany({ where: { sourceId: 'scratch' } })
  await app.db.lessonEntry.createMany({ data: entries.map((e, i) => ({ lessonId: lesson.id, entryId: e.id, position: i + 1 })) })
  // The backfill of migration 20261218080000_lesson_items: old book links become source items.
  await app.db.$executeRawUnsafe(`
    UPDATE lesson_entries le SET origin = 'SOURCE', source_key = l.source_unit || '|' || v.spanish_key || '|' || v.polish_key
    FROM lessons l, vocabulary_entries v WHERE l.id = le.lesson_id AND v.id = le.entry_id AND l.source_id IS NOT NULL`)
  return entries.length
}
