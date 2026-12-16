import type { FillMissingResult } from '@hiszpanski/shared'
import { Elysia, t } from 'elysia'
import type { AppContext } from '../../app-context'
import { HttpError, notFound } from '../../platform/http-errors'
import { parseId } from '../../platform/http'
import { findLesson, listLessonPairs } from '../lessons/lesson-repository'
import { describeAudioConfig } from './recording-spec'

const RANGE = /^bytes=(\d*)-(\d*)$/

/** Serves an MP3 with HTTP Range support (required by Safari on iOS for <audio>). */
export function fileResponse(path: string, rangeHeader: string | null, etag: string): Response {
  const file = Bun.file(path)
  const headers = {
    'Content-Type': 'audio/mpeg',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
    ETag: `"${etag}"`,
  }
  const match = rangeHeader ? RANGE.exec(rangeHeader) : null
  if (!match || (!match[1] && !match[2])) return new Response(file, { headers })
  const size = file.size
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  if (start >= size || start > end) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
  }
  return new Response(file.slice(start, end + 1), {
    status: 206,
    headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) },
  })
}

export function audioRoutes(ctx: AppContext) {
  return new Elysia()
    .get('/audio/config', () => describeAudioConfig(ctx.config.tts))
    .get(
      '/audio/entries/:entryId/:variant',
      async ({ params, request }) => {
        const entry = await ctx.db.vocabularyEntry.findUnique({ where: { id: parseId(params.entryId) } })
        if (!entry) throw notFound('Nie znaleziono pary')
        const file = await ctx.audio.playableFile(entry.spanish, params.variant)
        if (!file) throw new HttpError(404, 'audio_unavailable', 'Nagranie nie jest jeszcze gotowe')
        return fileResponse(file.path, request.headers.get('range'), file.key)
      },
      { params: t.Object({ entryId: t.String(), variant: t.Union([t.Literal('normal'), t.Literal('slow')]) }) },
    )
    .get('/lessons/:number/audio', async ({ params }) => {
      const lesson = await findLesson(ctx.db, parseId(params.number, 'numer lekcji'))
      const pairs = await listLessonPairs(ctx.db, lesson.id)
      return ctx.audio.lessonStatus(pairs.map((p) => p.spanish))
    })
    .post('/lessons/:number/audio/fill', async ({ params }): Promise<FillMissingResult> => {
      if (!ctx.audio.synthesisEnabled) {
        throw new HttpError(409, 'audio_unavailable', 'Synteza Azure jest wyłączona lub brakuje klucza i regionu')
      }
      const lesson = await findLesson(ctx.db, parseId(params.number, 'numer lekcji'))
      const pairs = await listLessonPairs(ctx.db, lesson.id)
      return { queued: await ctx.audio.fillMissing(pairs.map((p) => p.spanish)) }
    })
}
