import { IMPORT_LIMITS } from '@hiszpanski/shared'
import { Elysia, t } from 'elysia'
import type { AppContext } from '../../app-context'
import { HttpError } from '../../platform/http-errors'
import { parseId } from '../../platform/http'
import { findLesson } from '../lessons/lesson-repository'
import { commitImport } from './import-commit'
import { previewImport } from './import-preview'

async function readLimitedBody(request: Request): Promise<Uint8Array> {
  const declared = Number(request.headers.get('content-length') ?? 0)
  const tooLarge = new HttpError(413, 'payload_too_large', `Plik jest większy niż ${IMPORT_LIMITS.maxFileBytes / 1024} KB`)
  if (declared > IMPORT_LIMITS.maxFileBytes) throw tooLarge
  const bytes = new Uint8Array(await request.arrayBuffer())
  if (bytes.byteLength > IMPORT_LIMITS.maxFileBytes) throw tooLarge
  return bytes
}

const pairSchema = t.Object({
  lineNumber: t.Integer({ minimum: 1 }),
  spanish: t.String({ maxLength: 2000 }),
  polish: t.String({ maxLength: 2000 }),
})

export function importRoutes(ctx: AppContext) {
  return new Elysia({ prefix: '/lessons/:number/import' })
    .post(
      '/preview',
      async ({ params, request }) => {
        const lesson = await findLesson(ctx.db, parseId(params.number, 'numer lekcji'))
        return previewImport(ctx.db, ctx.audio, lesson.id, await readLimitedBody(request))
      },
      { parse: 'none' },
    )
    .post(
      '/',
      async ({ params, body }) => {
        const lesson = await findLesson(ctx.db, parseId(params.number, 'numer lekcji'))
        return commitImport({ db: ctx.db, audio: ctx.audio, clock: ctx.clock }, lesson.id, body.pairs)
      },
      { body: t.Object({ pairs: t.Array(pairSchema, { maxItems: IMPORT_LIMITS.maxPairs + 1 }) }) },
    )
}
