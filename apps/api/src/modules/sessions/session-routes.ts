import { QUALITIES } from '@hiszpanski/shared'
import { Elysia, t } from 'elysia'
import type { AppContext } from '../../app-context'
import { parseId } from '../../platform/http'
import { findLesson } from '../lessons/lesson-repository'
import { dashboardStats } from './dashboard'
import { activeSession, sessionState, startLearning, startPractice, startReview } from './session-flow'
import { checkItem, gradeItem, overrideItem } from './session-grading'

const itemParams = t.Object({ id: t.String(), itemId: t.String() })
const version = t.Integer({ minimum: 0 })
const quality = t.Union(QUALITIES.map((q) => t.Literal(q)))

export function sessionRoutes(ctx: AppContext) {
  const deps = { db: ctx.db, clock: ctx.clock, random: ctx.random }
  return new Elysia()
    .get('/dashboard', () => dashboardStats(ctx.db, ctx.clock))
    .post('/lessons/:number/learn', async ({ params }) => {
      const lesson = await findLesson(ctx.db, parseId(params.number, 'numer lekcji'))
      return startLearning(deps, lesson.id)
    })
    .post('/sessions/review', () => startReview(deps))
    .post('/sessions/practice', async () => ({ session: await startPractice(deps) }))
    .get('/sessions/active', async () => ({ session: await activeSession(deps) }))
    .get('/sessions/:id', ({ params }) => sessionState(deps, parseId(params.id)))
    .post(
      '/sessions/:id/items/:itemId/check',
      ({ params, body }) => checkItem(deps, parseId(params.id), parseId(params.itemId), body),
      { params: itemParams, body: t.Object({ expectedVersion: version, answer: t.String({ maxLength: 1000 }), giveUp: t.Boolean() }) },
    )
    .post(
      '/sessions/:id/items/:itemId/override',
      ({ params, body }) => overrideItem(deps, parseId(params.id), parseId(params.itemId), body),
      { params: itemParams, body: t.Object({ expectedVersion: version }) },
    )
    .post(
      '/sessions/:id/items/:itemId/grade',
      ({ params, body }) => gradeItem(deps, parseId(params.id), parseId(params.itemId), body),
      { params: itemParams, body: t.Object({ expectedVersion: version, quality }) },
    )
}
