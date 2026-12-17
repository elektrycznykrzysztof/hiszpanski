import { IMPORT_LIMITS } from '@hiszpanski/shared'
import { describeCodePoint, findIllegalXmlChar } from '../ssml/xml'
import { cleanText } from './text-normalize'

export interface ParsedLine {
  lineNumber: number
  raw: string
  spanish: string
  polish: string
  error: string | null
}

export class InvalidEncodingError extends Error {
  constructor() {
    super('File is not valid UTF-8')
  }
}

/** The first -, – or — surrounded by whitespace on both sides separates the pair. */
const SEPARATOR = /\s[-–—]\s/u

export function decodeUtf8(bytes: Uint8Array): string {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes)
    return text
  } catch {
    throw new InvalidEncodingError()
  }
}

export function splitLines(text: string): string[] {
  return text.replace(/^﻿/u, '').split(/\r\n|\r|\n/u)
}

export function parsePairLine(raw: string, lineNumber: number): ParsedLine {
  const match = SEPARATOR.exec(raw)
  if (!match) {
    return { lineNumber, raw, spanish: '', polish: '', error: 'Brak separatora „ - ” otoczonego spacjami' }
  }
  const spanish = cleanText(raw.slice(0, match.index))
  const polish = cleanText(raw.slice(match.index + match[0].length))
  return { lineNumber, raw, spanish, polish, error: validatePair(spanish, polish) }
}

/** Shared by the TXT parser and the server-side re-validation of submitted pairs. */
export function validatePair(spanish: string, polish: string): string | null {
  if (!spanish) return 'Pusta strona hiszpańska'
  if (!polish) return 'Pusta strona polska'
  for (const [label, text] of [['hiszpańska', spanish], ['polska', polish]] as const) {
    const illegal = findIllegalXmlChar(text)
    if (illegal) return `Niedozwolony znak ${describeCodePoint(illegal)} (strona ${label})`
    if (text.length > IMPORT_LIMITS.maxSideLength) {
      return `Strona ${label} przekracza ${IMPORT_LIMITS.maxSideLength} znaków`
    }
  }
  return null
}

/** Parses a decoded TXT file. Empty lines are skipped but keep their physical line numbers. */
export function parsePairs(text: string): ParsedLine[] {
  return splitLines(text)
    .map((raw, index) => ({ raw, lineNumber: index + 1 }))
    .filter(({ raw }) => raw.trim() !== '')
    .map(({ raw, lineNumber }) => parsePairLine(raw, lineNumber))
}
