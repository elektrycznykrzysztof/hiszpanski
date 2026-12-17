import type { SsmlProfile } from '@hiszpanski/shared'
import { escapeXml } from './xml'

export interface SsmlPair {
  spanish: string
  polish: string
}

export const SSML_NAMESPACES: Record<SsmlProfile, string> = {
  azure: 'http://www.w3.org/2001/10/synthesis',
  // Shortened, non-standard namespace requested as the "custom header" export option.
  custom: 'http://w3.org',
}

/** Fixed parameters of the lesson export; they do not follow the flashcard TTS settings. */
export const LESSON_SSML = {
  polishVoice: 'pl-PL-ZofiaNeural',
  spanishVoice: 'es-ES-AlvaroNeural',
  slowRate: '0.85',
  normalRate: '1.0',
  afterPolishMs: 1000,
  betweenSpanishMs: 1500,
  betweenPairsMs: 2000,
} as const

function pairBlock(pair: SsmlPair, isLast: boolean): string[] {
  const es = escapeXml(pair.spanish)
  const lines = [
    `  <voice name="${LESSON_SSML.polishVoice}">${escapeXml(pair.polish)}<break time="${LESSON_SSML.afterPolishMs}ms"/></voice>`,
    `  <voice name="${LESSON_SSML.spanishVoice}">`,
    `    <prosody rate="${LESSON_SSML.slowRate}">${es}</prosody>`,
    `    <break time="${LESSON_SSML.betweenSpanishMs}ms"/>`,
    `    <prosody rate="${LESSON_SSML.normalRate}">${es}</prosody>`,
  ]
  if (!isLast) lines.push(`    <break time="${LESSON_SSML.betweenPairsMs}ms"/>`)
  lines.push('  </voice>')
  return lines
}

/** Builds the whole export: a single <speak> root and nothing else. */
export function buildLessonSsml(pairs: SsmlPair[], profile: SsmlProfile): string {
  const open = `<speak version="1.0" xmlns="${SSML_NAMESPACES[profile]}" xml:lang="pl-PL">`
  const body = pairs.flatMap((pair, index) => pairBlock(pair, index === pairs.length - 1))
  return [open, ...body, '</speak>'].join('\n')
}
