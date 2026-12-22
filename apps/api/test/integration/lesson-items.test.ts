import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type {
  ApiErrorBody,
  CourseOverview,
  LessonDetail,
  LessonItemResult,
  LessonPair,
  SessionState,
  StartReviewResult,
} from '@hiszpanski/shared'
import { AULA_SOURCE_ID } from '@hiszpanski/shared'
import type { CourseDefinition } from '../../src/modules/course/course-catalog'
import type { CourseItem } from '../../src/modules/course/course-data'
import { importCourse } from '../../src/modules/course/course-import'
import { answerCurrent, createLesson, createTestApp, expectedAnswer, importText, migrateOnce, resetDb, type TestApp } from '../support/test-app'

const AZURE_ENV = { AZURE_SPEECH_KEY: 'test-key-not-real', AZURE_SPEECH_REGION: 'westeurope' }
const CONFIRM = { confirmCost: true }

const MINI_COURSE: CourseDefinition = {
  sourceId: AULA_SOURCE_ID,
  title: 'Mini',
  units: [
    { unit: 0, title: 'En el aula', firstPage: 10, lastPage: 13 },
    { unit: 1, title: 'Nosotros y nosotras', firstPage: 14, lastPage: 27 },
  ],
  dataFile: '',
}

function item(unit: number, page: number, position: number, spanish: string, polish: string): CourseItem {
  return { unit, page, position, spanish, polish, speechText: spanish, needsReview: false }
}

const BOOK: CourseItem[] = [
  item(0, 10, 1, 'Hola', 'Cześć'),
  item(0, 11, 2, 'la playa', 'plaża'),
  item(0, 12, 3, 'el libro', 'książka'),
  item(1, 14, 1, 'Adiós', 'Do widzenia'),
  item(1, 15, 2, 'la playa', 'plaża'),
]

let app: TestApp
let requestCounter = 0
const rid = () => `req-${++requestCounter}`

beforeAll(() => migrateOnce())
beforeEach(async () => {
  app = await createTestApp({ env: AZURE_ENV })
  await resetDb(app.db)
  await importCourse(app.db, MINI_COURSE, BOOK) // lessons 1 (Aula 0) and 2 (Aula 1)
})
afterEach(() => app.cleanup())
afterAll(async () => {
  const cleanup = await createTestApp()
  await resetDb(cleanup.db)
  await cleanup.cleanup()
})

const lesson = (n: number) => app.json<LessonDetail>('GET', `/api/lessons/${n}`)
const byText = (detail: LessonDetail, spanish: string, polish?: string) =>
  detail.pairs.find((p) => p.spanish === spanish && (polish === undefined || p.polish === polish)) as LessonPair

async function call(method: string, path: string, body?: unknown): Promise<{ status: number; body: LessonItemResult & ApiErrorBody }> {
  const response = await app.request(method, path, body)
  return { status: response.status, body: (await response.json()) as LessonItemResult & ApiErrorBody }
}

const add = (n: number, spanish: string, polish: string, requestId = rid()) =>
  call('POST', `/api/lessons/${n}/items`, { spanish, polish, requestId })
const edit = (n: number, pair: LessonPair, spanish: string, polish: string, requestId = rid()) =>
  call('PUT', `/api/lessons/${n}/items/${pair.itemId}`, { spanish, polish, requestId, expectedVersion: pair.version })
const remove = (n: number, pair: LessonPair) => call('DELETE', `/api/lessons/${n}/items/${pair.itemId}`)

async function ssml(n: number): Promise<string> {
  return (await app.request('GET', `/api/lessons/${n}/ssml?profile=azure`)).text()
}

async function generate(n: number): Promise<void> {
  await app.json('POST', `/api/lessons/${n}/audio/generate`, CONFIRM)
  await app.worker?.drain()
}

async function cardsOf(entryId: number) {
  return app.db.card.findMany({ where: { entryId }, include: { reviewState: true }, orderBy: { direction: 'asc' } })
}

/** Makes every introduced card due today, the way review tests do. */
async function makeAllDue(): Promise<void> {
  await app.db.reviewState.updateMany({
    data: {
      introducedAt: new Date('2026-02-20T08:00:00Z'),
      repetitions: 2,
      intervalDays: 6,
      dueDay: new Date('2026-03-02T00:00:00Z'),
      lastReviewedAt: new Date('2026-02-24T08:00:00Z'),
    },
  })
}

async function completeSession(state: SessionState): Promise<SessionState> {
  let current = state
  while (current.status === 'ACTIVE' && current.current) {
    current = await answerCurrent(app, current, { answer: await expectedAnswer(app, current) })
  }
  return current
}

describe('Dodaj słówko', () => {
  test('saves a trimmed pair at the end as manual, with both cards, and only queues its recording', async () => {
    const before = await lesson(1)
    const { status, body } = await add(1, '  ¿Dónde   está  el baño? ', ' Gdzie jest łazienka? ')
    expect(status).toBe(201)
    expect(body.item).toMatchObject({
      spanish: '¿Dónde está el baño?',
      polish: 'Gdzie jest łazienka?',
      origin: 'manual',
      edited: false,
      sourcePage: null,
      audio: 'pending',
      position: before.pairs.length + 1,
    })
    expect((await cardsOf(body.item.entryId)).map((c) => c.direction)).toEqual(['ES_PL', 'PL_ES'])
    const after = await lesson(1)
    expect(after.pairCount).toBe(before.pairCount + 1)
    expect(after.pairs.at(-1)?.itemId).toBe(body.item.itemId)
    expect(after.audio.pending).toBe(before.audio.pending + 1)
    expect(app.azure.calls).toHaveLength(0)
  })

  test('empty fields are refused by the server', async () => {
    for (const [spanish, polish] of [['', 'plaża'], ['la playa', '   '], ['  ', '']] as const) {
      const { status, body } = await add(1, spanish, polish)
      expect(status).toBe(422)
      expect(body.error.code).toBe('validation')
    }
    expect((await lesson(1)).pairCount).toBe(3)
  })

  test('an identical pair is pointed out; another translation of the same word is a new pair', async () => {
    const existing = byText(await lesson(1), 'la playa')
    const dup = await add(1, 'la  playa', 'plaża')
    expect(dup.status).toBe(409)
    expect(dup.body.error).toMatchObject({ code: 'duplicate', details: { itemId: existing.itemId } })
    const other = await add(1, 'la playa', 'wybrzeże')
    expect(other.status).toBe(201)
    expect((await lesson(1)).pairCount).toBe(4)
  })

  test('double click and retry with the same request id save once', async () => {
    const requestId = rid()
    const results = await Promise.all([add(1, 'el mar', 'morze', requestId), add(1, 'el mar', 'morze', requestId)])
    expect(results.every((r) => r.status === 200 || r.status === 201)).toBe(true)
    expect(new Set(results.map((r) => r.body.item.itemId)).size).toBe(1)
    const retry = await add(1, 'el mar', 'morze', requestId)
    expect(retry.body.item.itemId).toBe(results[0]?.body.item.itemId)
    expect((await lesson(1)).pairs.filter((p) => p.spanish === 'el mar')).toHaveLength(1)
  })

  test('a pair from another lesson keeps its history; the other lesson does not change', async () => {
    const mine = await createLesson(app, 'Moja')
    let session = await app.json<SessionState>('POST', '/api/lessons/1/learn')
    session = await answerCurrent(app, session, { answer: await expectedAnswer(app, session) })
    const events = await app.db.reviewEvent.count()
    const playa = byText(await lesson(1), 'la playa')
    const statesBefore = (await cardsOf(playa.entryId)).map((c) => c.reviewState)
    const { status, body } = await add(mine, 'la playa', 'plaża')
    expect(status).toBe(201)
    expect(body.item.entryId).toBe(playa.entryId)
    expect(body.item.sharedWith).toEqual(expect.arrayContaining([1, 2]))
    expect((await cardsOf(playa.entryId)).map((c) => c.reviewState)).toEqual(statesBefore)
    expect(await app.db.reviewEvent.count()).toBe(events)
    expect((await lesson(1)).pairCount).toBe(3)
  })

  test('a word added to a completed lesson is learnt in the next session of that lesson', async () => {
    const done = await completeSession(await app.json<SessionState>('POST', '/api/lessons/1/learn'))
    expect(done.status).toBe('COMPLETED')
    const { body } = await add(1, 'el sol', 'słońce')
    const next = await app.json<SessionState>('POST', '/api/lessons/1/learn')
    const items = await app.db.sessionItem.findMany({ where: { sessionId: next.id }, include: { card: true } })
    expect(items.some((i) => i.card.entryId === body.item.entryId)).toBe(true)
  })

  test('a text with a ready recording is linked at once; a new one is recorded with exactly 1 call', async () => {
    await generate(1)
    const calls = app.azure.calls.length
    const mine = await createLesson(app, 'Moja')
    const reused = await add(mine, 'Hola', 'Hej')
    expect(reused.body.item.audio).toBe('ready')
    expect(app.azure.calls).toHaveLength(calls)
    const fresh = await add(1, 'la montaña', 'góra')
    expect(fresh.body.item.audio).toBe('pending')
    await app.worker?.drain()
    expect(app.azure.calls).toHaveLength(calls + 1)
    expect(byText(await lesson(1), 'la montaña').audio).toBe('ready')
  })

  test('an empty lesson can be filled again', async () => {
    const mine = await createLesson(app, 'Pusta')
    const { body } = await add(mine, 'uno', 'jeden')
    await remove(mine, body.item)
    expect((await lesson(mine)).pairCount).toBe(0)
    expect((await add(mine, 'dos', 'dwa')).status).toBe(201)
  })
})

describe('automatic recordings of typed words', () => {
  test("a word added to the user's own lesson is recorded without any further click", async () => {
    const mine = await createLesson(app, 'Moja')
    const { body } = await add(mine, 'el gato', 'kot')
    await app.worker?.drain()
    expect(app.azure.calls).toHaveLength(1) // the course words still wait for an approval
    expect(app.azure.calls[0]?.body).toContain('>el gato<')
    expect(app.azure.calls[0]?.body).not.toContain('kot')
    expect((await app.request('GET', `/api/audio/entries/${body.item.entryId}`)).status).toBe(200)
  })

  test('double click, a second translation, and remove + add again cost one synthesis', async () => {
    const mine = await createLesson(app, 'Moja')
    const requestId = rid()
    await Promise.all([add(mine, 'el gato', 'kot', requestId), add(mine, 'el gato', 'kot', requestId)])
    await add(mine, 'el gato', 'kocur')
    await app.worker?.drain()
    const first = byText(await lesson(mine), 'el gato', 'kot')
    await remove(mine, first)
    const again = await add(mine, 'el gato', 'kot')
    expect(again.body).toMatchObject({ restored: true, item: { audio: 'ready' } })
    await app.worker?.drain()
    expect(app.azure.calls).toHaveLength(1)
  })

  test('without a key the word is saved unrecorded; with a key the button records it, but not TXT pairs', async () => {
    const noKey = await createTestApp({ env: { AZURE_SPEECH_REGION: 'westeurope' } })
    const mine = await createLesson(app, 'Moja')
    const saved = await noKey.request('POST', `/api/lessons/${mine}/items`, { spanish: 'el gato', polish: 'kot', requestId: rid() })
    await noKey.cleanup()
    expect(saved.status).toBe(201)
    await importText(app, mine, 'el pez - ryba')
    const before = await lesson(mine)
    expect(byText(before, 'el gato').audio).toBe('missing')
    expect(before.audio).toMatchObject({ missing: 2, generationAllowed: true, generation: { pairs: 1, missing: 1 } })
    await generate(mine)
    expect(app.azure.calls).toHaveLength(1)
    const after = await lesson(mine)
    expect(byText(after, 'el gato').audio).toBe('ready')
    expect(byText(after, 'el pez').audio).toBe('missing')
  })

  test('a changed Spanish text of an own word is recorded; the waiting old text is dropped', async () => {
    const mine = await createLesson(app, 'Moja')
    const typo = await add(mine, 'el gatto', 'kot')
    const fixed = await edit(mine, typo.body.item, 'el gato', 'kot')
    expect(fixed.body.item.audio).toBe('pending')
    await app.worker?.drain()
    expect(app.azure.calls).toHaveLength(1)
    expect(app.azure.calls[0]?.body).toContain('>el gato<')
    await edit(mine, fixed.body.item, 'el gato', 'kocur')
    await app.worker?.drain()
    expect(app.azure.calls).toHaveLength(1)
  })

  test('a rejected key pauses new words too, until the user resumes from the own lesson', async () => {
    const mine = await createLesson(app, 'Moja')
    app.azure.enqueue(() => new Response('denied', { status: 401 }))
    await add(mine, 'el gato', 'kot')
    await app.worker?.drain()
    expect((await add(mine, 'el perro', 'pies')).status).toBe(201)
    await app.worker?.drain()
    expect(app.azure.calls).toHaveLength(1)
    expect((await lesson(mine)).audio).toMatchObject({ pending: 2, generation: { pending: 2 } })
    expect((await lesson(mine)).audio.pausedReason).not.toBeNull()
    await generate(mine)
    expect((await lesson(mine)).audio).toMatchObject({ ready: 2, pausedReason: null })
  })
})

describe('Edytuj', () => {
  test('a translation change keeps the recording and progress and calls Azure 0 times', async () => {
    await generate(1)
    const calls = app.azure.calls.length
    const libro = byText(await lesson(1), 'el libro')
    const asset = (await app.db.vocabularyEntry.findUniqueOrThrow({ where: { id: libro.entryId } })).audioAssetId
    const { status, body } = await edit(1, libro, 'el libro', 'podręcznik')
    expect(status).toBe(200)
    expect(body.item).toMatchObject({ itemId: libro.itemId, position: libro.position, sourcePage: 12, edited: true, audio: 'ready' })
    expect(body.item.version).toBe(libro.version + 1)
    expect((await app.db.vocabularyEntry.findUniqueOrThrow({ where: { id: body.item.entryId } })).audioAssetId).toBe(asset)
    expect(app.azure.calls).toHaveLength(calls)
    expect(await ssml(1)).toContain('podręcznik')
  })

  test('a Spanish change unlinks the old MP3 without deleting it; generation makes exactly 1 call', async () => {
    await generate(1)
    const calls = app.azure.calls.length
    const assets = await app.db.pronunciationAsset.count()
    const libro = byText(await lesson(1), 'el libro')
    const { body } = await edit(1, libro, 'los libros', 'książki')
    expect(body.item.audio).toBe('missing')
    expect(await app.db.pronunciationAsset.count()).toBe(assets)
    await generate(1)
    expect(app.azure.calls).toHaveLength(calls + 1)
    expect(byText(await lesson(1), 'los libros').audio).toBe('ready')
  })

  test('saving without changes, a duplicate and a stale version change nothing', async () => {
    const detail = await lesson(1)
    const libro = byText(detail, 'el libro')
    const same = await edit(1, libro, ' el libro ', 'książka')
    expect(same.body.item).toMatchObject({ version: libro.version, edited: false })
    const dup = await edit(1, libro, 'Hola', 'Cześć')
    expect(dup.status).toBe(409)
    expect(dup.body.error).toMatchObject({ code: 'duplicate', details: { itemId: byText(detail, 'Hola').itemId } })
    await edit(1, libro, 'el libro', 'tom')
    const stale = await edit(1, libro, 'el libro', 'wolumin')
    expect(stale.status).toBe(409)
    expect(stale.body.error.code).toBe('conflict')
    expect((stale.body.error.details as { current: LessonPair }).current.polish).toBe('tom')
    expect(byText(await lesson(1), 'el libro').polish).toBe('tom')
  })

  test('retrying the same save is not counted twice', async () => {
    const libro = byText(await lesson(1), 'el libro')
    const requestId = rid()
    const first = await edit(1, libro, 'el libro', 'tom', requestId)
    const retry = await edit(1, libro, 'el libro', 'tom', requestId)
    expect(retry.status).toBe(200)
    expect(retry.body.item.version).toBe(first.body.item.version)
  })

  test('a book pair shared by two lessons is corrected only in one, with its progress', async () => {
    let session = await app.json<SessionState>('POST', '/api/lessons/2/learn')
    session = await completeSession(session)
    const original = byText(await lesson(1), 'la playa')
    const statesBefore = (await cardsOf(original.entryId)).map((c) => c.reviewState)
    const events = await app.db.reviewEvent.count()

    const { body } = await edit(1, original, 'la playa', 'brzeg morza')
    expect(body.item.entryId).not.toBe(original.entryId)
    expect(byText(await lesson(2), 'la playa').polish).toBe('plaża')
    const copied = (await cardsOf(body.item.entryId)).map((c) => c.reviewState)
    expect(copied.map((s) => s?.repetitions)).toEqual(statesBefore.map((s) => s?.repetitions))
    expect(copied.map((s) => s?.dueDay)).toEqual(statesBefore.map((s) => s?.dueDay))
    expect(await app.db.reviewEvent.count()).toBe(events)
    expect(await ssml(1)).toContain('brzeg morza')
    expect(await ssml(2)).not.toContain('brzeg morza')
  })

  test('a manual item can be edited too', async () => {
    const mine = await createLesson(app, 'Moja')
    const { body } = await add(mine, 'el perro', 'pies')
    const edited = await edit(mine, body.item, 'el perro', 'piesek')
    expect(edited.body.item).toMatchObject({ origin: 'manual', edited: true, polish: 'piesek', entryId: body.item.entryId })
  })

  test('the question on screen shows the corrected pair, unanswered and without penalty', async () => {
    let session = await app.json<SessionState>('POST', '/api/lessons/1/learn')
    const current = session.current!
    const pair = (await lesson(1)).pairs.find((p) => p.entryId === current.entryId) as LessonPair
    const checked = await app.json<SessionState>('POST', `/api/sessions/${session.id}/items/${current.itemId}/check`, {
      expectedVersion: session.version,
      answer: 'zła odpowiedź',
      giveUp: false,
    })
    expect(checked.current?.checked).not.toBeNull()
    const events = await app.db.reviewEvent.count()
    await edit(1, pair, `${pair.spanish} (bis)`, `${pair.polish} (bis)`)
    session = await app.json<SessionState>('GET', `/api/sessions/${session.id}`)
    expect(session.version).toBeGreaterThan(checked.version)
    expect(session.current?.itemId).toBe(current.itemId)
    expect(session.current?.checked).toBeNull()
    expect(session.current?.prompt).toContain('(bis)')
    expect(await app.db.reviewEvent.count()).toBe(events)
    const graded = await answerCurrent(app, session, { answer: await expectedAnswer(app, session) })
    expect(graded.progress.answered).toBe(1)
  })
})

describe('Usuń z lekcji', () => {
  test('one recording, two lessons: removing from the first keeps the pair in the second, its reviews and SSML', async () => {
    await generate(1)
    const calls = app.azure.calls.length
    await completeSession(await app.json<SessionState>('POST', '/api/lessons/1/learn'))
    await completeSession(await app.json<SessionState>('POST', '/api/lessons/2/learn'))
    const playa = byText(await lesson(1), 'la playa')

    const removed = await remove(1, playa)
    expect(removed.status).toBe(200)
    const first = await lesson(1)
    expect(first.pairs.map((p) => p.spanish)).not.toContain('la playa')
    expect(first.pairCount).toBe(2)
    expect(byText(await lesson(2), 'la playa').audio).toBe('ready')
    expect(await ssml(1)).not.toContain('la playa')
    expect(await ssml(2)).toContain('la playa')

    await makeAllDue()
    const review = await app.json<StartReviewResult>('POST', '/api/sessions/review')
    const reviewCards = await app.db.sessionItem.findMany({ where: { sessionId: review.session?.id }, include: { card: true } })
    expect(reviewCards.some((i) => i.card.entryId === playa.entryId)).toBe(true)

    // Removing the last link pauses its reviews; the open questions about it disappear.
    await remove(2, byText(await lesson(2), 'la playa'))
    const after = await app.json<SessionState>('GET', `/api/sessions/${review.session?.id}`)
    const left = await app.db.sessionItem.findMany({ where: { sessionId: after.id, status: { not: 'GRADED' } }, include: { card: true } })
    expect(left.some((i) => i.card.entryId === playa.entryId)).toBe(false)
    expect((await cardsOf(playa.entryId)).every((c) => c.reviewState?.repetitions === 2)).toBe(true) // schedule kept
    const graded = await app.db.sessionItem.count({ where: { sessionId: review.session?.id, status: 'GRADED' } })
    const dashboard = await app.json<{ dueToday: number }>('GET', '/api/dashboard')
    expect(dashboard.dueToday).toBe((await app.db.reviewState.count()) - 2 - graded) // the paused pair is not due
    expect(await app.db.pronunciationAsset.count({ where: { status: 'READY' } })).toBeGreaterThan(0)

    // „Cofnij” and adding the same pair again restore progress and audio with no synthesis.
    const undo = await call('POST', `/api/lessons/1/items/${playa.itemId}/restore`)
    expect(undo.body.restored).toBe(true)
    expect(byText(await lesson(1), 'la playa').position).toBe(playa.position)
    const again = await add(2, 'la playa', 'plaża')
    expect(again.status).toBe(200)
    expect(again.body).toMatchObject({ restored: true, item: { audio: 'ready', entryId: playa.entryId } })
    expect(app.azure.calls).toHaveLength(calls)
  })

  test('a removed card leaves the running session without a grade', async () => {
    const session = await app.json<SessionState>('POST', '/api/lessons/1/learn')
    const current = session.current!
    const pair = (await lesson(1)).pairs.find((p) => p.entryId === current.entryId) as LessonPair
    await remove(1, pair)
    const after = await app.json<SessionState>('GET', `/api/sessions/${session.id}`)
    expect(after.current?.entryId).not.toBe(current.entryId)
    expect(await app.db.reviewEvent.count()).toBe(0)
    const finished = await completeSession(after)
    expect(finished.status).toBe('COMPLETED')
  })

  test('an item of another lesson is not found', async () => {
    const hola = byText(await lesson(1), 'Hola')
    expect((await call('DELETE', `/api/lessons/2/items/${hola.itemId}`)).status).toBe(404)
    expect((await edit(2, hola, 'Hola', 'Hej')).status).toBe(404)
    expect((await lesson(1)).pairCount).toBe(3)
  })
})

describe('re-import of the book', () => {
  test('keeps manual items, corrections and removals; the report tells them apart', async () => {
    const detail = await lesson(1)
    await add(1, 'el sol', 'słońce')
    await edit(1, byText(detail, 'el libro'), 'el libro', 'tom')
    await remove(1, byText(detail, 'Hola'))

    // Restart: a new app instance against the same database, then the import again.
    await app.cleanup()
    app = await createTestApp({ env: AZURE_ENV })
    await importCourse(app.db, MINI_COURSE, BOOK)

    const after = await lesson(1)
    expect(after.pairs.map((p) => `${p.spanish}=${p.polish}`)).toEqual(['la playa=plaża', 'el libro=tom', 'el sol=słońce'])
    expect(byText(after, 'el libro')).toMatchObject({ sourcePage: 12, edited: true, origin: 'source' })
    const overview = await app.json<CourseOverview>('GET', '/api/courses/aula')
    expect(overview.lessons[0]).toMatchObject({ sourceItems: 3, removedSourceItems: 1, editedItems: 1, manualItems: 1, pairs: 3 })
    expect(app.azure.calls).toHaveLength(0)
  })

  test('a removed book item stays removed after a re-import and can still be restored', async () => {
    const hola = byText(await lesson(1), 'Hola')
    await remove(1, hola)
    await importCourse(app.db, MINI_COURSE, BOOK)
    expect(byText(await lesson(1), 'Hola')).toBeUndefined()
    await call('POST', `/api/lessons/1/items/${hola.itemId}/restore`)
    expect(byText(await lesson(1), 'Hola')).toMatchObject({ position: 1, sourcePage: 10 })
  })
})
