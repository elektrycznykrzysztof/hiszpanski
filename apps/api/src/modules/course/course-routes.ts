import type { CourseImportResult, CourseOverview, GenerateAudioResult } from '@hiszpanski/shared'
import { Elysia, t } from 'elysia'
import type { AppContext } from '../../app-context'
import { COST_CONSENT, REPEAT_COST_CONSENT, requireConsent, requireSynthesis } from '../audio/audio-routes'
import { AULA_COURSE } from './course-catalog'
import { loadCourseItems } from './course-data'
import { importCourse } from './course-import'
import { courseLessonIds, courseOverview } from './course-overview'

export function courseRoutes(ctx: AppContext) {
  const course = AULA_COURSE
  return new Elysia({ prefix: '/courses/aula' })
    .get('/', (): Promise<CourseOverview> => courseOverview(ctx, course))
    .post('/import', async (): Promise<CourseImportResult> => importCourse(ctx.db, course, await loadCourseItems(course)))
    .post(
      '/audio/generate',
      async ({ body }): Promise<GenerateAudioResult> => {
        requireConsent(body.confirmCost, COST_CONSENT)
        requireSynthesis(ctx.audio)
        return ctx.audio.generateMissing(await courseLessonIds(ctx.db, course))
      },
      { body: t.Object({ confirmCost: t.Boolean() }) },
    )
    .post(
      '/audio/retry-uncertain',
      async ({ body }): Promise<GenerateAudioResult> => {
        requireConsent(body.acceptRepeatCost, REPEAT_COST_CONSENT)
        requireSynthesis(ctx.audio)
        return ctx.audio.retryUncertain(await courseLessonIds(ctx.db, course))
      },
      { body: t.Object({ acceptRepeatCost: t.Boolean() }) },
    )
}
