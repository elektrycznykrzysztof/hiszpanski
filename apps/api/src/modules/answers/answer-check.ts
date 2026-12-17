import type { AnswerVerdict, CheckResult, Quality } from '@hiszpanski/shared'

export type AnswerLanguage = 'es' | 'pl'

const EDGE_PUNCTUATION = /^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu

/** Case-, spacing- and edge-punctuation-insensitive form. Inner characters are kept. */
export function normalizeAnswer(text: string): string {
  return text
    .normalize('NFC')
    .toLocaleLowerCase('es')
    .replace(/\s+/gu, ' ')
    .replace(EDGE_PUNCTUATION, '')
}

const SPANISH_DIACRITICS: Record<string, string> = {
  á: 'a',
  é: 'e',
  í: 'i',
  ó: 'o',
  ú: 'u',
  ü: 'u',
  ñ: 'n',
}

/** Removes only the Spanish diacritics that may be omitted without penalty. */
export function foldSpanishDiacritics(normalized: string): string {
  return normalized.replace(/[áéíóúüñ]/gu, (char) => SPANISH_DIACRITICS[char] ?? char)
}

export interface AnswerInput {
  answer: string
  giveUp: boolean
  language: AnswerLanguage
  expected: string
  /** All accepted forms, including `expected`. */
  variants: string[]
}

export function checkAnswer(input: AnswerInput): CheckResult {
  const variants = unique([input.expected, ...input.variants])
  const base = { answer: input.answer, expected: input.expected, acceptedVariants: variants, overridden: false }
  if (input.giveUp) {
    return { ...base, verdict: 'unknown', matched: null, suggestedQuality: 0 }
  }
  const given = normalizeAnswer(input.answer)
  const exact = given === '' ? undefined : variants.find((v) => normalizeAnswer(v) === given)
  if (exact !== undefined) return { ...base, verdict: 'correct', matched: exact, suggestedQuality: 4 }
  const accented = input.language === 'es' && given !== '' ? findAccentMatch(given, variants) : undefined
  if (accented !== undefined) return { ...base, verdict: 'accent', matched: accented, suggestedQuality: 4 }
  return { ...base, verdict: 'incorrect', matched: null, suggestedQuality: 2 }
}

function findAccentMatch(given: string, variants: string[]): string | undefined {
  const folded = foldSpanishDiacritics(given)
  return variants.find((v) => foldSpanishDiacritics(normalizeAnswer(v)) === folded)
}

export function isPassingVerdict(verdict: AnswerVerdict): boolean {
  return verdict === 'correct' || verdict === 'accent'
}

export function overrideAsCorrect(result: CheckResult): CheckResult {
  return { ...result, verdict: 'correct', matched: result.answer, overridden: true, suggestedQuality: 4 as Quality }
}

function unique(values: string[]): string[] {
  return [...new Set(values)]
}
