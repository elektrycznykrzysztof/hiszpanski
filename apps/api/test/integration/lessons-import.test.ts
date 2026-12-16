import { DOMParser } from '@xmldom/xmldom'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ImportPreview, LessonDetail } from '@hiszpanski/shared'
import { createLesson, createTestApp, importText, migrateOnce, resetDb, SAMPLE_TXT, utf8, type TestApp } from '../support/test-app'

let app: TestApp

beforeAll(async () => {
  migrateOnce()
  app = await createTestApp()
})
beforeEach(() => resetDb(app.db))
afterAll(() => app.cleanup())

describe('lessons and TXT import', () => {
  test('two new lessons get numbers 1 and 2 and keep them', async () => {
    expect(await createLesson(app, 'Powitania')).toBe(1)
    expect(await createLesson(app)).toBe(2)
    const lessons = await app.json<{ number: number; displayName: string }[]>('GET', '/api/lessons')
    expect(lessons.map((l) => l.displayName)).toEqual(['Lekcja 1 — Powitania', 'Lekcja 2'])
  })

  test('numbers stay unique under concurrent creation and are not derived from counts', async () => {
    const numbers = await Promise.all(Array.from({ length: 8 }, () => createLesson(app)))
    expect([...numbers].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    await app.db.lesson.delete({ where: { number: 8 } })
    expect(await createLesson(app)).toBe(9)
  })

  test('import does not create lessons', async () => {
    const response = await app.request('POST', '/api/lessons/1/import/preview', utf8(SAMPLE_TXT))
    expect(response.status).toBe(404)
    expect(await app.db.lesson.count()).toBe(0)
  })

  test('four sample pairs → eight directional cards; re-import adds nothing and keeps results', async () => {
    await createLesson(app, 'Powitania')
    const first = await importText(app, 1, SAMPLE_TXT)
    expect(first.added).toBe(4)
    expect(await app.db.card.count()).toBe(8)
    await app.db.reviewState.updateMany({ data: { repetitions: 2, intervalDays: 6, introducedAt: new Date() } })

    const preview = await app.json<ImportPreview>('POST', '/api/lessons/1/import/preview', utf8(SAMPLE_TXT))
    expect(preview.counts).toEqual({ valid: 0, invalid: 0, duplicate: 4 })
    const second = await app.json<{ added: number; skippedDuplicates: number }>('POST', '/api/lessons/1/import', {
      pairs: preview.lines.map((l) => ({ lineNumber: l.lineNumber, spanish: l.spanish, polish: l.polish })),
    })
    expect(second).toMatchObject({ added: 0, skippedDuplicates: 4 })
    expect(await app.db.card.count()).toBe(8)
    expect(await app.db.reviewState.count({ where: { repetitions: 2, intervalDays: 6 } })).toBe(8)
  })

  test('preview reports the right line number and reason for a bad line, with BOM and CRLF', async () => {
    await createLesson(app)
    const text = '﻿Buenos días - Dzień dobry\r\n\r\nsin separador\r\nHola -  \r\nBuenos   días - Dzień dobry\r\n'
    const preview = await app.json<ImportPreview>('POST', '/api/lessons/1/import/preview', utf8(text))
    expect(preview.counts).toEqual({ valid: 1, invalid: 2, duplicate: 1 })
    const errors = preview.lines.filter((l) => l.status === 'error').map((l) => [l.lineNumber, l.raw, l.reason])
    expect(errors).toEqual([
      [3, 'sin separador', 'Brak separatora „ - ” otoczonego spacjami'],
      [4, 'Hola -  ', 'Pusta strona polska'],
    ])
    expect(preview.lines[0]?.spanish).toBe('Buenos días')
    expect(await app.db.vocabularyEntry.count()).toBe(0)
  })

  test('server re-validates submitted pairs and rejects the whole import atomically', async () => {
    await createLesson(app)
    const response = await app.request('POST', '/api/lessons/1/import', {
      pairs: [
        { lineNumber: 1, spanish: 'Hola', polish: 'Cześć' },
        { lineNumber: 2, spanish: 'Adiós', polish: '   ' },
        { lineNumber: 3, spanish: 'Mal\u0001', polish: 'Źle' },
      ],
    })
    expect(response.status).toBe(422)
    const body = (await response.json()) as { error: { details: { lineNumber: number }[] } }
    expect(body.error.details.map((d) => d.lineNumber)).toEqual([2, 3])
    expect(await app.db.vocabularyEntry.count()).toBe(0)
  })

  test('invalid UTF-8 and oversized files are rejected', async () => {
    await createLesson(app)
    const invalid = await app.request('POST', '/api/lessons/1/import/preview', new Uint8Array([0x48, 0xc3, 0x28, 0x0a]))
    expect(invalid.status).toBe(422)
    const big = await app.request('POST', '/api/lessons/1/import/preview', utf8('a - b\n'.repeat(60_000)))
    expect(big.status).toBe(413)
  })

  test('identical pair in another lesson is linked, shown in both lessons, with shared cards', async () => {
    await createLesson(app)
    await createLesson(app)
    await importText(app, 1, SAMPLE_TXT)
    const preview = await app.json<ImportPreview>('POST', '/api/lessons/2/import/preview', utf8('Buenos días - Dzień dobry\nHola - Cześć\nHola - Witaj'))
    expect(preview.lines[0]?.linkedLessons).toEqual([1])
    const result = await importText(app, 2, 'Buenos días - Dzień dobry\nHola - Cześć\nHola - Witaj')
    expect(result).toMatchObject({ added: 3, linkedFromOtherLessons: 1 })
    expect(await app.db.card.count()).toBe(8 + 4)
    const lesson2 = await app.json<LessonDetail>('GET', '/api/lessons/2')
    expect(lesson2.pairs.map((p) => `${p.spanish} - ${p.polish}`)).toEqual(['Buenos días - Dzień dobry', 'Hola - Cześć', 'Hola - Witaj'])
    expect(lesson2.pairs[0]?.sharedWith).toEqual([1])
  })

  test('concurrent imports of the same pairs do not duplicate entries or cards', async () => {
    await createLesson(app)
    await createLesson(app)
    await Promise.all([importText(app, 1, SAMPLE_TXT), importText(app, 2, SAMPLE_TXT), importText(app, 1, SAMPLE_TXT)])
    expect(await app.db.vocabularyEntry.count()).toBe(4)
    expect(await app.db.card.count()).toBe(8)
    expect(await app.db.lessonEntry.count({ where: { lesson: { number: 1 } } })).toBe(4)
    expect(await app.db.lessonEntry.count({ where: { lesson: { number: 2 } } })).toBe(4)
  })
})

describe('SSML download', () => {
  test('lesson 1 downloads as 1.txt with four blocks; lesson 2 does not pollute it', async () => {
    await createLesson(app)
    await createLesson(app)
    await importText(app, 1, SAMPLE_TXT)
    await importText(app, 2, 'Gracias - Dziękuję\nBuenos días - Dzień dobry')
    const response = await app.request('GET', '/api/lessons/1/ssml')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8')
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="1.txt"')
    const bytes = new Uint8Array(await response.arrayBuffer())
    expect([...bytes.slice(0, 3)]).not.toEqual([0xef, 0xbb, 0xbf])
    const text = new TextDecoder().decode(bytes)
    expect(text.startsWith('<speak ')).toBe(true)
    expect(text.endsWith('</speak>')).toBe(true)
    expect(text).not.toContain('```')
    expect(text).not.toContain('<?xml')
    expect(text).not.toContain('Gracias')
    const doc = new DOMParser().parseFromString(text, 'application/xml')
    expect(doc.getElementsByTagName('voice')).toHaveLength(8)
    expect(doc.documentElement?.getAttribute('xmlns')).toBe('http://www.w3.org/2001/10/synthesis')

    const second = await app.request('GET', '/api/lessons/2/ssml?profile=custom')
    expect(second.headers.get('content-disposition')).toBe('attachment; filename="2.txt"')
    const secondText = await second.text()
    expect(secondText.startsWith('<speak version="1.0" xmlns="http://w3.org" xml:lang="pl-PL">')).toBe(true)
    expect(secondText).toContain('Buenos días')
  })

  test('empty lesson has nothing to export', async () => {
    await createLesson(app)
    expect((await app.request('GET', '/api/lessons/1/ssml')).status).toBe(404)
  })
})
