import { IMPORT_LIMITS, type ImportPreview, type ImportPreviewLine } from '@hiszpanski/shared'
import type { Db } from '../../platform/db'
import { HttpError } from '../../platform/http-errors'
import type { AudioService } from '../audio/audio-service'
import { findExistingEntries, type ExistingEntry } from './entry-lookup'
import { pairKey } from './text-normalize'
import { decodeUtf8, InvalidEncodingError, parsePairs, type ParsedLine } from './txt-parser'

export function decodeImportFile(bytes: Uint8Array): string {
  if (bytes.byteLength > IMPORT_LIMITS.maxFileBytes) {
    throw new HttpError(413, 'payload_too_large', `Plik jest większy niż ${IMPORT_LIMITS.maxFileBytes / 1024} KB`)
  }
  try {
    return decodeUtf8(bytes)
  } catch (error) {
    if (error instanceof InvalidEncodingError) {
      throw new HttpError(422, 'invalid_encoding', 'Plik nie jest poprawnie zakodowany w UTF-8')
    }
    throw error
  }
}

function toPreviewLine(line: ParsedLine): ImportPreviewLine {
  return {
    lineNumber: line.lineNumber,
    raw: line.raw,
    spanish: line.spanish,
    polish: line.polish,
    status: line.error ? 'error' : 'valid',
    reason: line.error,
    duplicateOf: null,
    linkedLessons: [],
  }
}

function markDuplicates(lines: ImportPreviewLine[], existing: Map<string, ExistingEntry>, lessonId: number): void {
  const seen = new Set<string>()
  for (const line of lines.filter((l) => l.status === 'valid')) {
    const key = pairKey(line.spanish, line.polish)
    const entry = existing.get(key)
    if (seen.has(key)) {
      Object.assign(line, { status: 'duplicate', duplicateOf: 'file', reason: 'Para powtórzona w pliku' })
    } else if (entry?.lessonIds.includes(lessonId)) {
      Object.assign(line, { status: 'duplicate', duplicateOf: 'lesson', reason: 'Para już jest w tej lekcji' })
    } else if (entry) {
      line.linkedLessons = entry.lessonNumbers
    }
    seen.add(key)
  }
}

export async function previewImport(
  db: Db,
  audio: AudioService,
  lessonId: number,
  bytes: Uint8Array,
): Promise<ImportPreview> {
  const lines = parsePairs(decodeImportFile(bytes)).map(toPreviewLine)
  if (lines.length > IMPORT_LIMITS.maxPairs) {
    throw new HttpError(413, 'payload_too_large', `Plik ma więcej niż ${IMPORT_LIMITS.maxPairs} par`)
  }
  const valid = lines.filter((l) => l.status === 'valid')
  markDuplicates(lines, await findExistingEntries(db, valid), lessonId)
  const newTexts = lines.filter((l) => l.status === 'valid').map((l) => l.spanish)
  const missingRecordings = audio.synthesisEnabled ? await audio.countMissing(newTexts) : 0
  return {
    lines,
    counts: {
      valid: lines.filter((l) => l.status === 'valid').length,
      invalid: lines.filter((l) => l.status === 'error').length,
      duplicate: lines.filter((l) => l.status === 'duplicate').length,
    },
    audio: {
      willSynthesize: audio.synthesisEnabled && missingRecordings > 0,
      missingRecordings,
      uniqueTexts: new Set(newTexts).size,
    },
  }
}
