import { describe, expect, test } from 'bun:test'
import type { ImportPreview } from '@hiszpanski/shared'
import { pairsToSave, toDraft, unresolvedErrors } from './import-draft'

const preview: ImportPreview = {
  counts: { valid: 1, invalid: 1, duplicate: 1 },
  audio: { willSynthesize: false, missingRecordings: 0, uniqueTexts: 1 },
  lines: [
    { lineNumber: 1, raw: 'Hola - Cześć', spanish: 'Hola', polish: 'Cześć', status: 'valid', reason: null, duplicateOf: null, linkedLessons: [] },
    { lineNumber: 2, raw: 'zle', spanish: '', polish: '', status: 'error', reason: 'x', duplicateOf: null, linkedLessons: [] },
    { lineNumber: 3, raw: 'Hola - Cześć', spanish: 'Hola', polish: 'Cześć', status: 'duplicate', reason: 'x', duplicateOf: 'file', linkedLessons: [] },
  ],
}

describe('import draft', () => {
  test('errors must be fixed or explicitly skipped; duplicates are skipped', () => {
    const lines = toDraft(preview)
    expect(unresolvedErrors(lines).map((l) => l.lineNumber)).toEqual([2])
    expect(pairsToSave(lines).map((p) => p.lineNumber)).toEqual([1])
    Object.assign(lines[1]!, { spanish: 'Adiós', polish: 'Do widzenia', edited: true })
    expect(unresolvedErrors(lines)).toEqual([])
    expect(pairsToSave(lines).map((p) => p.lineNumber)).toEqual([1, 2])
    Object.assign(lines[1]!, { skip: true })
    expect(pairsToSave(lines).map((p) => p.lineNumber)).toEqual([1])
  })
})
