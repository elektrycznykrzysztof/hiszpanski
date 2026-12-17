export interface VoiceLike {
  lang: string
  name: string
  default?: boolean
}

function normalizedLang(voice: VoiceLike): string {
  return voice.lang.replace('_', '-').toLowerCase()
}

/** Prefers es-ES, then any other Spanish voice; null when the browser has none. */
export function pickSpanishVoice<T extends VoiceLike>(voices: readonly T[]): T | null {
  const spain = voices.filter((v) => normalizedLang(v) === 'es-es')
  if (spain.length > 0) return spain.find((v) => v.default) ?? spain[0] ?? null
  return voices.find((v) => normalizedLang(v).startsWith('es')) ?? null
}
