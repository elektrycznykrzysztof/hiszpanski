import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { SessionState, StartReviewResult } from '@hiszpanski/shared'
import { answerCurrent, createLesson, createTestApp, expectedAnswer, importText, migrateOnce, resetDb, type TestApp } from '../support/test-app'

let app: TestApp

beforeAll(async () => {
  migrateOnce()
  app = await createTestApp()
})
beforeEach(async () => {
  await resetDb(app.db)
  app.clock.set('2026-04-10T08:00:00Z')
})
afterAll(() => app.cleanup())

async function seedDueCards(pairs: number): Promise<void> {
  await createLesson(app)
  const text = Array.from({ length: pairs }, (_, i) => `palabra${i} - słowo${i}`).join('\n')
  await importText(app, 1, text)
  await app.db.reviewState.updateMany({
    data: {
      introducedAt: new Date('2026-04-01T08:00:00Z'),
      repetitions: 2,
      intervalDays: 6,
      dueDay: new Date('2026-04-10T00:00:00Z'),
      lastReviewedAt: new Date('2026-04-04T08:00:00Z'),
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

describe('stage 3 selection', () => {
  test('70 cards due today → session of 50, the other 20 stay visible and come next', async () => {
    await seedDueCards(35)
    const first = await app.json<StartReviewResult>('POST', '/api/sessions/review')
    expect(first.session?.progress.remaining).toBe(50)
    expect(first.session?.dueRemaining).toBe(20)
    const items = await app.db.sessionItem.findMany({ where: { sessionId: first.session?.id } })
    expect(new Set(items.map((i) => i.cardId)).size).toBe(50)
    const done = await completeSession(first.session!)
    expect(done.dueRemaining).toBe(20)
    const dashboard = await app.json<{ dueToday: number }>('GET', '/api/dashboard')
    expect(dashboard.dueToday).toBe(20)
    const second = await app.json<StartReviewResult>('POST', '/api/sessions/review')
    expect(second.session?.progress.remaining).toBe(20)
  })

  test('3 due cards → session of exactly 3 (no padding)', async () => {
    await seedDueCards(2)
    await app.db.reviewState.updateMany({ where: { cardId: 4 }, data: { dueDay: new Date('2026-04-20T00:00:00Z') } })
    const result = await app.json<StartReviewResult>('POST', '/api/sessions/review')
    expect(result.session?.progress.remaining).toBe(3)
  })

  test('difficult and overdue cards are picked first when over the limit', async () => {
    await seedDueCards(35)
    await app.db.reviewState.updateMany({ where: { cardId: { in: [69, 70] } }, data: { easeFactor: 1.3 } })
    await app.db.reviewState.updateMany({ where: { cardId: 68 }, data: { dueDay: new Date('2026-04-01T00:00:00Z') } })
    const result = await app.json<StartReviewResult>('POST', '/api/sessions/review')
    const items = await app.db.sessionItem.findMany({ where: { sessionId: result.session?.id }, orderBy: { position: 'asc' } })
    const ids = items.map((i) => i.cardId)
    expect(ids).toContain(68)
    expect(ids).toContain(69)
    expect(ids).toContain(70)
    expect(ids.slice(0, 4)).toEqual(expect.arrayContaining([68, 69, 70]))
  })

  test('reverse directions of a pair are not adjacent when avoidable', async () => {
    await seedDueCards(5)
    const result = await app.json<StartReviewResult>('POST', '/api/sessions/review')
    const items = await app.db.sessionItem.findMany({
      where: { sessionId: result.session?.id },
      orderBy: { position: 'asc' },
      include: { card: true },
    })
    for (let i = 1; i < items.length; i++) expect(items[i]?.card.entryId).not.toBe(items[i - 1]?.card.entryId as number)
  })

  test('nothing due → next due date and optional practice that does not move the schedule', async () => {
    await seedDueCards(2)
    await app.db.reviewState.updateMany({ data: { dueDay: new Date('2026-04-15T00:00:00Z') } })
    const result = await app.json<StartReviewResult>('POST', '/api/sessions/review')
    expect(result).toEqual({ session: null, nextDueDay: '2026-04-15' })
    const { session } = await app.json<{ session: SessionState }>('POST', '/api/sessions/practice')
    expect(session.kind).toBe('PRACTICE')
    await completeSession(session)
    expect(await app.db.reviewState.count({ where: { dueDay: new Date('2026-04-15T00:00:00Z'), intervalDays: 6 } })).toBe(4)
  })

  test('after a lesson, an encore of difficult items is added if slots are free; it does not move schedules', async () => {
    await createLesson(app)
    await importText(app, 1, 'uno - jeden\ndos - dwa\ntres - trzy')
    let state = await app.json<SessionState>('POST', '/api/lessons/1/learn')
    state = await answerCurrent(app, state, { giveUp: true })
    while (state.stage < 3 && state.current) state = await answerCurrent(app, state, { answer: await expectedAnswer(app, state) })
    expect(state.stage).toBe(3)
    expect(state.current?.kind).toBe('ENCORE')
    expect(state.current?.prompt).toBe('uno')
    const before = await app.db.reviewState.findFirstOrThrow({ where: { cardId: state.current?.cardId } })
    state = await answerCurrent(app, state, { answer: 'jeden', quality: 5 })
    expect(state.status).toBe('COMPLETED')
    const after = await app.db.reviewState.findFirstOrThrow({ where: { cardId: before.cardId } })
    expect(after.intervalDays).toBe(before.intervalDays)
    expect(after.dueDay).toEqual(before.dueDay)
    expect(state.summary?.firstAttempt).toEqual({ correct: 5, total: 6 })
    expect(state.summary?.corrections).toBe(1)
    expect(state.summary?.hardest[0]).toMatchObject({ spanish: 'uno', errors: 1 })
  })
})
