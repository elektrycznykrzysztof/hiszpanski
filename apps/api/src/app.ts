import { Elysia } from 'elysia'
import type { AppContext } from './app-context'
import { audioRoutes } from './modules/audio/audio-routes'
import { courseRoutes } from './modules/course/course-routes'
import { healthRoutes } from './modules/health/health-routes'
import { importRoutes } from './modules/import/import-routes'
import { lessonItemRoutes } from './modules/lessons/lesson-item-routes'
import { lessonRoutes } from './modules/lessons/lesson-routes'
import { maintenanceRoutes } from './modules/maintenance/maintenance-routes'
import { reminderRoutes } from './modules/reminders/reminder-routes'
import { sessionRoutes } from './modules/sessions/session-routes'
import { ssmlRoutes } from './modules/ssml/ssml-routes'
import { isAuthorized, unauthorized } from './platform/basic-auth'
import { HttpError } from './platform/http-errors'
import { jsonError } from './platform/http'
import { staticFiles } from './platform/static-files'

function api(ctx: AppContext) {
  return new Elysia({ prefix: '/api' })
    .use(healthRoutes(ctx))
    .use(lessonRoutes(ctx))
    .use(lessonItemRoutes(ctx))
    .use(importRoutes(ctx))
    .use(ssmlRoutes(ctx))
    .use(audioRoutes(ctx))
    .use(courseRoutes(ctx))
    .use(sessionRoutes(ctx))
    .use(reminderRoutes(ctx))
    .use(maintenanceRoutes(ctx))
}

export function createApp(ctx: AppContext) {
  const auth = ctx.config.basicAuth
  const app = new Elysia()
    .onRequest(({ request }) => {
      if (!auth || new URL(request.url).pathname === '/api/health') return
      if (!isAuthorized(request.headers.get('authorization'), auth)) return unauthorized()
    })
    .onError(({ code, error }) => {
      if (error instanceof HttpError) return jsonError(error)
      if (code === 'VALIDATION') return jsonError(new HttpError(400, 'validation', 'Nieprawidłowe dane żądania'))
      if (code === 'NOT_FOUND') return jsonError(new HttpError(404, 'not_found', 'Nie znaleziono zasobu'))
      if (code === 'PARSE') return jsonError(new HttpError(400, 'validation', 'Nieprawidłowy format danych'))
      console.error('[api] unexpected error', error)
      return jsonError(new HttpError(500, 'internal', 'Wystąpił nieoczekiwany błąd serwera'))
    })
    .use(api(ctx))
  return ctx.config.webDistPath ? app.use(staticFiles(ctx.config.webDistPath)) : app
}
