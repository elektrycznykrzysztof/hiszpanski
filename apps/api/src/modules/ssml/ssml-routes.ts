import { Elysia, t } from 'elysia'
import type { AppContext } from '../../app-context'
import { HttpError } from '../../platform/http-errors'
import { parseId } from '../../platform/http'
import { findLesson, listLessonPairs } from '../lessons/lesson-repository'
import { buildLessonSsml } from './lesson-ssml'

/** Generated locally; downloading never calls Azure. */
export function ssmlRoutes(ctx: AppContext) {
  return new Elysia().get(
    '/lessons/:number/ssml',
    async ({ params, query }) => {
      const lesson = await findLesson(ctx.db, parseId(params.number, 'numer lekcji'))
      const pairs = await listLessonPairs(ctx.db, lesson.id)
      if (pairs.length === 0) throw new HttpError(404, 'not_found', 'Lekcja jest pusta — najpierw zaimportuj pary')
      const ssml = buildLessonSsml(pairs, query.profile ?? 'azure')
      return new Response(new TextEncoder().encode(ssml), {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Disposition': `attachment; filename="${lesson.number}.txt"`,
          'Cache-Control': 'no-store',
        },
      })
    },
    { query: t.Object({ profile: t.Optional(t.Union([t.Literal('azure'), t.Literal('custom')])) }) },
  )
}
