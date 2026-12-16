import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { DashboardStats, SessionState, StartReviewResult } from '@hiszpanski/shared'
import {
  answerCurrent,
  createLesson,
  createTestApp,
  expectedAnswer,
  finishStage,
  importText,
  migrateOnce,
  resetDb,
  SAMPLE_TXT,
  type TestApp,
} from '../support/test-app'

let app: TestApp

beforeAll(async () => {
  migrateOnce()
  app = await createTestApp()
})
beforeEach(async () => {
  await resetDb(app.db)
  app.clock.set('2026-03-02T09:00:00Z')
})
afterAll(() => app.cleanup())

async function startLesson(text = SAMPLE_TXT): Promise<SessionState> {
  await createLesson(app, 'Test')
  await importText(app, 1, text)
  return app.json<SessionState>('POST', '/api/lessons/1/learn')
}

async function stateOf(cardDirection: 'ES_PL' | 'PL_ES', spanish: string) {
  const card = await app.db.card.findFirstOrThrow({
    where: { direction: cardDirection, entry: { spanish } },
    include: { reviewState: true, events: true },
  })
  return card
}

describe('learning stages', () => {
  test('stage 1 ES→PL in lesson order, stage 2 PL→ES, then stage 3 completes', async () => {
    let state = await startLesson()
    expect(state.stage).toBe(1)
    expect(state.current?.direction).toBe('ES_PL')
    expect(state.current?.prompt).toBe('Buenos días')
    expect(state.current?.lessonNumbers).toEqual([1])
    state = await finishStage(app, state, 1)
    expect(state.stage).toBe(2)
    expect(state.current?.direction).toBe('PL_ES')
    state = await finishStage(app, state, 2)
    // All cards were just introduced and are due tomorrow: stage 3 has nothing due → completed.
    expect(state.status).toBe('COMPLETED')
    expect(state.summary?.firstAttempt).toEqual({ correct: 8, total: 8 })
    expect(state.summary?.upcoming).toEqual([{ day: '2026-03-03', count: 8 }])
    expect(state.nextDueDay).toBe('2026-03-03')
  })

  test('accent omission passes; a typo needs a correction; PL→ES error leaves ES→PL untouched', async () => {
    let state = await startLesson('veintiséis - dwadzieścia sześć\nHola - Cześć')
    state = await finishStage(app, state, 1)
    expect(state.stage).toBe(2)
    // Find the "veintiséis" card in stage 2 and answer without accent.
    while (state.current?.prompt !== 'dwadzieścia sześć') state = await answerCurrent(app, state, { answer: await expectedAnswer(app, state) })
    const item = state.current
    const checked = await app.json<SessionState>('POST', `/api/sessions/${state.id}/items/${item.itemId}/check`, {
      expectedVersion: state.version,
      answer: 'veintiseis',
      giveUp: false,
    })
    expect(checked.current?.checked).toMatchObject({ verdict: 'accent', suggestedQuality: 4, expected: 'veintiséis' })

    // Fresh lesson for the typo scenario
    await resetDb(app.db)
    state = await startLesson('veintiséis - dwadzieścia sześć\nHola - Cześć\nAdiós - Do widzenia\nGracias - Dziękuję\nSí - Tak')
    state = await finishStage(app, state, 1)
    const esBefore = await stateOf('ES_PL', 'veintiséis')
    while (state.current?.prompt !== 'dwadzieścia sześć') state = await answerCurrent(app, state, { answer: await expectedAnswer(app, state) })
    state = await answerCurrent(app, state, { answer: 'ventiseis' })
    expect(state.progress.corrections).toBe(1)
    const esAfter = await stateOf('ES_PL', 'veintiséis')
    expect(esAfter.reviewState).toEqual(esBefore.reviewState)
    expect(esAfter.events).toHaveLength(esBefore.events.length)
    const pl = await stateOf('PL_ES', 'veintiséis')
    expect(pl.reviewState).toMatchObject({ repetitions: 0, intervalDays: 1, errorCount: 1 })
    expect(pl.events[0]?.verdict).toBe('incorrect')
  })

  test('a failed card returns after three other cards and must be passed before stage ends', async () => {
    let state = await startLesson('a - 1\nb - 2\nc - 3\nd - 4\ne - 5\nf - 6')
    expect(state.current?.prompt).toBe('a')
    state = await answerCurrent(app, state, { giveUp: true })
    const order: string[] = []
    while (state.stage === 1 && state.current) {
      order.push(state.current.prompt + (state.current.kind === 'CORRECTION' ? '*' : ''))
      state = await answerCurrent(app, state, { answer: await expectedAnswer(app, state) })
    }
    expect(order).toEqual(['b', 'c', 'd', 'a*', 'e', 'f'])
  })

  test('correction in the same session does not extend the interval or change EF again', async () => {
    let state = await startLesson('a - 1\nb - 2')
    state = await answerCurrent(app, state, { answer: 'zzz' })
    const afterFail = (await stateOf('ES_PL', 'a')).reviewState
    expect(afterFail).toMatchObject({ repetitions: 0, intervalDays: 1 })
    state = await answerCurrent(app, state, { answer: '2' })
    state = await answerCurrent(app, state, { answer: '1', quality: 5 })
    const afterCorrection = await stateOf('ES_PL', 'a')
    expect(afterCorrection.reviewState?.intervalDays).toBe(1)
    expect(afterCorrection.reviewState?.easeFactor).toBe(afterFail?.easeFactor as number)
    expect(afterCorrection.reviewState?.dueDay?.toISOString().slice(0, 10)).toBe('2026-03-03')
    expect(afterCorrection.events.map((e) => e.affectsSchedule)).toEqual([true, false])
  })

  test('manual acceptance of an equivalent translation before grading', async () => {
    let state = await startLesson('Hola - Cześć')
    const item = state.current!
    state = await app.json<SessionState>('POST', `/api/sessions/${state.id}/items/${item.itemId}/check`, {
      expectedVersion: state.version,
      answer: 'Witaj',
      giveUp: false,
    })
    expect(state.current?.checked?.verdict).toBe('incorrect')
    state = await app.json<SessionState>('POST', `/api/sessions/${state.id}/items/${item.itemId}/override`, { expectedVersion: state.version })
    expect(state.current?.checked).toMatchObject({ verdict: 'correct', overridden: true, suggestedQuality: 4 })
  })

  test('known variants of the same question are accepted', async () => {
    await createLesson(app)
    await importText(app, 1, 'esperar - czekać\nesperar - mieć nadzieję')
    let state = await app.json<SessionState>('POST', '/api/lessons/1/learn')
    const item = state.current!
    state = await app.json<SessionState>('POST', `/api/sessions/${state.id}/items/${item.itemId}/check`, {
      expectedVersion: state.version,
      answer: state.current?.prompt === 'esperar' ? 'mieć nadzieję' : 'x',
      giveUp: false,
    })
    expect(state.current?.checked?.verdict).toBe('correct')
  })
})

describe('idempotency and resume', () => {
  test('retried grade and a second tab do not count twice', async () => {
    const state = await startLesson()
    const item = state.current!
    const checked = await app.json<SessionState>('POST', `/api/sessions/${state.id}/items/${item.itemId}/check`, {
      expectedVersion: state.version,
      answer: 'Dzień dobry',
      giveUp: false,
    })
    const body = { expectedVersion: checked.version, quality: 4 }
    const path = `/api/sessions/${state.id}/items/${item.itemId}/grade`
    const [a, b, c] = await Promise.all([app.request('POST', path, body), app.request('POST', path, body), app.request('POST', path, body)])
    expect([a.status, b.status, c.status]).toEqual([200, 200, 200])
    expect(await app.db.reviewEvent.count({ where: { cardId: item.cardId } })).toBe(1)
    expect((await stateOf('ES_PL', 'Buenos días')).reviewState?.attemptCount).toBe(1)

    // A stale tab trying to check the next card with an old version gets 409 and the current state.
    const fresh = await app.json<SessionState>('GET', `/api/sessions/${state.id}`)
    const stale = await app.request('POST', `/api/sessions/${state.id}/items/${fresh.current?.itemId}/check`, {
      expectedVersion: checked.version,
      answer: 'x',
      giveUp: false,
    })
    expect(stale.status).toBe(409)
    const conflict = (await stale.json()) as { error: { details: SessionState } }
    expect(conflict.error.details.current?.itemId).toBe(fresh.current?.itemId as number)
  })

  test('interrupt in stage 2, restart the app, resume on another device: same question and queue', async () => {
    let state = await startLesson()
    state = await finishStage(app, state, 1)
    state = await answerCurrent(app, state, { answer: 'zzz' })
    const item = state.current!
    state = await app.json<SessionState>('POST', `/api/sessions/${state.id}/items/${item.itemId}/check`, {
      expectedVersion: state.version,
      answer: 'Trabajo en un banco',
      giveUp: false,
    })
    const queueBefore = await app.db.sessionItem.findMany({ where: { sessionId: state.id }, orderBy: { position: 'asc' } })

    // "Restart": a brand-new app instance with its own database connection.
    const restarted = await createTestApp({ clock: app.clock })
    try {
      const { session } = await restarted.json<{ session: SessionState }>('GET', '/api/sessions/active')
      expect(session.id).toBe(state.id)
      expect(session.stage).toBe(2)
      expect(session.current).toEqual(state.current)
      expect(session.current?.checked?.answer).toBe('Trabajo en un banco')
      expect(session.version).toBe(state.version)
      const queueAfter = await restarted.db.sessionItem.findMany({ where: { sessionId: state.id }, orderBy: { position: 'asc' } })
      expect(queueAfter).toEqual(queueBefore)
      const dashboard = await restarted.json<DashboardStats>('GET', '/api/dashboard')
      expect(dashboard.activeSession).toMatchObject({ id: state.id, stage: 2, lessonNumber: 1 })
    } finally {
      await restarted.cleanup()
    }
  })

  test('re-importing into a finished lesson teaches only the new pairs', async () => {
    let state = await startLesson()
    state = await finishStage(app, state, 1)
    state = await finishStage(app, state, 2)
    expect(state.status).toBe('COMPLETED')
    await importText(app, 1, `${SAMPLE_TXT}\nGracias - Dziękuję`)
    state = await app.json<SessionState>('POST', '/api/lessons/1/learn')
    expect(state.progress.remaining).toBe(1)
    expect(state.current?.prompt).toBe('Gracias')
    expect(await app.db.reviewState.count({ where: { introducedAt: { not: null } } })).toBe(8)
  })
})

describe('scheduled reviews', () => {
  async function reviewAll(quality: 4 | 2 = 4): Promise<SessionState> {
    const result = await app.json<StartReviewResult>('POST', '/api/sessions/review')
    let state = result.session!
    while (state.status === 'ACTIVE' && state.current) {
      const fail = quality === 2 && state.current.kind === 'PRIMARY'
      state = await answerCurrent(app, state, fail ? { answer: 'zzz', quality: 2 } : { answer: await expectedAnswer(app, state) })
    }
    return state
  }

  test('planned grades 4, 4, 4 give intervals 1, 6, 15 days', async () => {
    let state = await startLesson('Hola - Cześć')
    state = await finishStage(app, state, 1)
    state = await finishStage(app, state, 2)
    const intervals = async () => (await stateOf('ES_PL', 'Hola')).reviewState?.intervalDays
    expect(await intervals()).toBe(1)
    const empty = await app.json<StartReviewResult>('POST', '/api/sessions/review')
    expect(empty).toEqual({ session: null, nextDueDay: '2026-03-03' })
    app.clock.set('2026-03-03T18:00:00Z')
    await reviewAll()
    expect(await intervals()).toBe(6)
    app.clock.set('2026-03-09T07:00:00Z')
    await reviewAll()
    expect(await intervals()).toBe(15)
    expect((await stateOf('ES_PL', 'Hola')).reviewState?.dueDay?.toISOString().slice(0, 10)).toBe('2026-03-24')
  })

  test('a failed review resets the streak; practice before the due date keeps the schedule', async () => {
    let state = await startLesson('Hola - Cześć')
    state = await finishStage(app, state, 1)
    state = await finishStage(app, state, 2)
    app.clock.set('2026-03-03T10:00:00Z')
    await reviewAll()
    const before = (await stateOf('ES_PL', 'Hola')).reviewState
    expect(before?.repetitions).toBe(2)
    const { session } = await app.json<{ session: SessionState }>('POST', '/api/sessions/practice')
    let practice = session
    while (practice.status === 'ACTIVE' && practice.current) {
      const primary = practice.current.kind === 'PRIMARY'
      practice = await answerCurrent(app, practice, primary ? { answer: 'zzz', quality: 2 } : { answer: await expectedAnswer(app, practice) })
    }
    expect(practice.summary?.corrections).toBe(2)
    const after = (await stateOf('ES_PL', 'Hola')).reviewState
    expect(after?.intervalDays).toBe(before?.intervalDays as number)
    expect(after?.dueDay).toEqual(before?.dueDay as Date)
    app.clock.set('2026-03-09T10:00:00Z')
    await reviewAll(2)
    expect((await stateOf('ES_PL', 'Hola')).reviewState).toMatchObject({ repetitions: 0, intervalDays: 1 })
  })

  test('due day follows the Warsaw calendar around the DST switch', async () => {
    app.clock.set('2026-03-28T23:30:00Z') // 00:30 on 29 March in Warsaw (CET→CEST night)
    let state = await startLesson('Hola - Cześć')
    state = await answerCurrent(app, state, { answer: 'Cześć' })
    expect((await stateOf('ES_PL', 'Hola')).reviewState?.dueDay?.toISOString().slice(0, 10)).toBe('2026-03-30')
    const events = await app.db.reviewEvent.findMany()
    expect(events[0]?.answeredAt.toISOString()).toBe('2026-03-28T23:30:00.000Z')
  })
})
