import { LESSON_ITEM_MAX_LENGTH, type LessonItemResult, type LessonPair } from '@hiszpanski/shared'
import { Elysia, t } from 'elysia'
import type { AppContext } from '../../app-context'
import { parseId } from '../../platform/http'
import { addLessonItem, removeLessonItem, restoreLessonItem, updateLessonItem, type ItemChange } from './lesson-items'
import { findLesson, type StoredLessonPair } from './lesson-repository'

const text = t.String({ maxLength: LESSON_ITEM_MAX_LENGTH * 2 })
const requestId = t.String({ minLength: 1, maxLength: 100 })

export async function withAudio(ctx: AppContext, pairs: StoredLessonPair[]): Promise<LessonPair[]> {
  const states = await ctx.audio.recordingStates(pairs.map((p) => p.entryId))
  return pairs.map((p) => ({ ...p, audio: states.get(p.entryId) ?? 'missing' }))
}

/** Słówka: add, edit, remove and restore items of one lesson. */
export function lessonItemRoutes(ctx: AppContext) {
  const deps = { db: ctx.db, clock: ctx.clock, random: ctx.random, recordings: ctx.audio }
  const lessonId = async (number: string) => (await findLesson(ctx.db, parseId(number, 'numer lekcji'))).id
  const result = async (change: ItemChange): Promise<LessonItemResult> => ({
    item: (await withAudio(ctx, [change.item]))[0] as LessonPair,
    restored: change.restored,
  })
  return new Elysia({ prefix: '/lessons/:number/items' })
    .post(
      '/',
      async ({ params, body, set }) => {
        const change = await addLessonItem(deps, await lessonId(params.number), body)
        set.status = change.restored ? 200 : 201
        return result(change)
      },
      { body: t.Object({ spanish: text, polish: text, requestId }) },
    )
    .put(
      '/:itemId',
      async ({ params, body }) =>
        result(await updateLessonItem(deps, await lessonId(params.number), parseId(params.itemId), body)),
      { body: t.Object({ spanish: text, polish: text, requestId, expectedVersion: t.Integer({ minimum: 0 }) }) },
    )
    .delete('/:itemId', async ({ params }) =>
      result(await removeLessonItem(deps, await lessonId(params.number), parseId(params.itemId))),
    )
    .post('/:itemId/restore', async ({ params }) =>
      result(await restoreLessonItem(deps, await lessonId(params.number), parseId(params.itemId))),
    )
}
