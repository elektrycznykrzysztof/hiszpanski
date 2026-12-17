/** NFC + collapsed whitespace + trimmed. Keeps case, accents and punctuation. */
export function normalizeForKey(text: string): string {
  return text.normalize('NFC').replace(/\s+/gu, ' ').trim()
}

/** Trimmed NFC text used for storage and recordings; inner spacing is preserved. */
export function cleanText(text: string): string {
  return text.normalize('NFC').trim()
}

export function pairKey(spanish: string, polish: string): string {
  return JSON.stringify([normalizeForKey(spanish), normalizeForKey(polish)])
}

/**
 * Speech text as stored and as part of the recording key: NFC, trimmed, inner whitespace
 * collapsed. Letters, accents and punctuation are kept, so "¿Qué?" and "Qué" are different recordings.
 */
export function normalizeSpeech(text: string): string {
  return normalizeForKey(text)
}
