import { AULA_SOURCE_ID, type GenerateAudioResult, type LessonAudioStatus } from '@hiszpanski/shared'
import { Elysia, t } from 'elysia'
import type { AppContext } from '../../app-context'
import { HttpError, notFound } from '../../platform/http-errors'
import { parseId } from '../../platform/http'
import { findLesson, type LessonRow } from '../lessons/lesson-repository'
import type { AudioService, RecordingScope } from './audio-service'

const RANGE = /^bytes=(\d*)-(\d*)$/

const STATE_MESSAGES: Record<string, string> = {
  missing: 'Brak nagrania',
  pending: 'Nagranie czeka w kolejce',
  uncertain: 'Nagranie do sprawdzenia',
  failed: 'Nie udało się wygenerować nagrania',
  review: 'Pozycja do weryfikacji: bez nagrania',
}

/** Serves MP3 bytes with HTTP Range support (required by Safari on iOS for <audio>). */
export function audioResponse(bytes: Uint8Array, rangeHeader: string | null, etag: string): Response {
  const headers = {
    'Content-Type': 'audio/mpeg',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-cache',
    ETag: `"${etag}"`,
  }
  const size = bytes.byteLength
  const match = rangeHeader ? RANGE.exec(rangeHeader) : null
  if (!match || (!match[1] && !match[2])) return new Response(bytes, { headers: { ...headers, 'Content-Length': String(size) } })
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  if (start >= size || start > end) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
  }
  return new Response(bytes.slice(start, end + 1), {
    status: 206,
    headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) },
  })
}

export function isCourseLesson(lesson: Pick<LessonRow, 'sourceId'>): boolean {
  return lesson.sourceId === AULA_SOURCE_ID
}

export function recordingScope(lesson: Pick<LessonRow, 'sourceId'>): RecordingScope {
  return isCourseLesson(lesson) ? 'all' : 'typed'
}

export function requireSynthesis(audio: AudioService): void {
  if (!audio.synthesisEnabled) {
    throw new HttpError(409, 'audio_unavailable', 'Synteza Azure jest wyłączona: brakuje AZURE_SPEECH_KEY lub AZURE_SPEECH_REGION')
  }
}

export function requireConsent(given: boolean, message: string): void {
  if (!given) throw new HttpError(400, 'validation', message)
}

export const COST_CONSENT = 'Potwierdź koszt syntezy przed wygenerowaniem nagrań'
export const REPEAT_COST_CONSENT = 'Potwierdź, że Azure może naliczyć koszt tych tekstów ponownie'

async function lessonForSynthesis(ctx: AppContext, number: string): Promise<LessonRow> {
  const lesson = await findLesson(ctx.db, parseId(number, 'numer lekcji'))
  if (!(await ctx.audio.lessonStatus(lesson.id, recordingScope(lesson))).generationAllowed) {
    throw new HttpError(409, 'audio_unavailable', 'Nagrania Azure powstają tylko dla kursu Aula 0–9 i słówek dodanych ręcznie')
  }
  return lesson
}

export function audioRoutes(ctx: AppContext) {
  return new Elysia()
    .get('/audio/config', () => ctx.audio.config)
    .get('/audio/entries/:entryId', async ({ params, request }) => {
      const recording = await ctx.audio.entryRecording(parseId(params.entryId))
      if (recording === null) throw notFound('Nie znaleziono pary')
      if (typeof recording === 'string') {
        throw new HttpError(404, 'audio_unavailable', STATE_MESSAGES[recording] ?? 'Brak nagrania', { state: recording })
      }
      if (request.headers.get('if-none-match') === `"${recording.checksum}"`) return new Response(null, { status: 304 })
      return audioResponse(recording.audio, request.headers.get('range'), recording.checksum)
    })
    .get('/lessons/:number/audio', async ({ params }): Promise<LessonAudioStatus> => {
      const lesson = await findLesson(ctx.db, parseId(params.number, 'numer lekcji'))
      return ctx.audio.lessonStatus(lesson.id, recordingScope(lesson))
    })
    .post(
      '/lessons/:number/audio/generate',
      async ({ params, body }): Promise<GenerateAudioResult> => {
        requireConsent(body.confirmCost, COST_CONSENT)
        requireSynthesis(ctx.audio)
        const lesson = await lessonForSynthesis(ctx, params.number)
        return ctx.audio.generateMissing([lesson.id], recordingScope(lesson))
      },
      { body: t.Object({ confirmCost: t.Boolean() }) },
    )
    .post(
      '/lessons/:number/audio/retry-uncertain',
      async ({ params, body }): Promise<GenerateAudioResult> => {
        requireConsent(body.acceptRepeatCost, REPEAT_COST_CONSENT)
        requireSynthesis(ctx.audio)
        const lesson = await lessonForSynthesis(ctx, params.number)
        return ctx.audio.retryUncertain([lesson.id], recordingScope(lesson))
      },
      { body: t.Object({ acceptRepeatCost: t.Boolean() }) },
    )
}
