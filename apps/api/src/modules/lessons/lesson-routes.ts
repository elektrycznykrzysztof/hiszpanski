import { LESSON_TITLE_MAX_LENGTH, type LessonDetail } from '@hiszpanski/shared'
import { Elysia, t } from 'elysia'
import type { AppContext } from '../../app-context'
import { parseId } from '../../platform/http'
import { recordingScope } from '../audio/audio-routes'
import { withAudio } from './lesson-item-routes'
import { findLesson, insertLesson, lessonCounts, listLessonPairs, listLessonSummaries, toSummary } from './lesson-repository'

export function lessonRoutes(ctx: AppContext) {
  return new Elysia({ prefix: '/lessons' })
    .get('/', () => listLessonSummaries(ctx.db))
    .post(
      '/',
      async ({ body, set }) => {
        const title = body.title?.trim() || null
        const lesson = await insertLesson(ctx.db, title)
        set.status = 201
        return toSummary(lesson)
      },
      { body: t.Object({ title: t.Optional(t.Nullable(t.String({ maxLength: LESSON_TITLE_MAX_LENGTH }))) }) },
    )
    .get('/:number', async ({ params }): Promise<LessonDetail> => {
      const lesson = await findLesson(ctx.db, parseId(params.number, 'numer lekcji'))
      const pairs = await listLessonPairs(ctx.db, lesson.id)
      return {
        ...toSummary(lesson, await lessonCounts(ctx.db, lesson.id)),
        pairs: await withAudio(ctx, pairs),
        audio: await ctx.audio.lessonStatus(lesson.id, recordingScope(lesson)),
      }
    })
}
