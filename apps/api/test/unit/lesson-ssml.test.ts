import { DOMParser } from '@xmldom/xmldom'
import { describe, expect, test } from 'bun:test'
import { buildLessonSsml } from '../../src/modules/ssml/lesson-ssml'
import { escapeXml } from '../../src/modules/ssml/xml'

const SAMPLE = [
  { spanish: 'Buenos días', polish: 'Dzień dobry' },
  { spanish: '¿Cómo te llamas?', polish: 'Jak masz na imię?' },
  { spanish: 'Tengo veintitrés años.', polish: 'Mam dwadzieścia trzy lata.' },
  { spanish: 'Trabajo en un banco.', polish: 'Pracuję w banku.' },
]

const REFERENCE_TWO_PAIRS = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="pl-PL">
  <voice name="pl-PL-ZofiaNeural">Dzień dobry<break time="1000ms"/></voice>
  <voice name="es-ES-AlvaroNeural">
    <prosody rate="0.85">Buenos días</prosody>
    <break time="1500ms"/>
    <prosody rate="1.0">Buenos días</prosody>
    <break time="2000ms"/>
  </voice>
  <voice name="pl-PL-ZofiaNeural">Jak masz na imię?<break time="1000ms"/></voice>
  <voice name="es-ES-AlvaroNeural">
    <prosody rate="0.85">¿Cómo te llamas?</prosody>
    <break time="1500ms"/>
    <prosody rate="1.0">¿Cómo te llamas?</prosody>
  </voice>
</speak>`

export function analyzeSsml(xml: string) {
  const errors: string[] = []
  const doc = new DOMParser({ onError: (level, message) => errors.push(`${level}: ${message}`) }).parseFromString(
    xml,
    'application/xml',
  )
  const root = doc.documentElement
  if (!root) throw new Error('no root')
  const all = (name: string) => Array.from(doc.getElementsByTagName(name))
  const breaks = all('break').map((b) => b.getAttribute('time'))
  return {
    errors,
    root,
    voices: all('voice'),
    prosodies: all('prosody'),
    breaks,
    count: (time: string) => breaks.filter((t) => t === time).length,
  }
}

describe('lesson SSML export', () => {
  test('matches the reference output for the first two sample pairs exactly', () => {
    expect(buildLessonSsml(SAMPLE.slice(0, 2), 'azure')).toBe(REFERENCE_TWO_PAIRS)
  })

  test('N pairs produce 2N voices, 2N prosodies, N×1000, N×1500, (N−1)×2000 breaks', () => {
    for (const n of [1, 2, 4]) {
      const xml = buildLessonSsml(SAMPLE.slice(0, n), 'azure')
      const parsed = analyzeSsml(xml)
      expect(parsed.errors).toEqual([])
      expect(parsed.root.tagName).toBe('speak')
      expect(parsed.root.getAttribute('xmlns')).toBe('http://www.w3.org/2001/10/synthesis')
      expect(parsed.root.getAttribute('xml:lang')).toBe('pl-PL')
      expect(parsed.voices).toHaveLength(2 * n)
      expect(parsed.prosodies).toHaveLength(2 * n)
      expect(parsed.count('1000ms')).toBe(n)
      expect(parsed.count('1500ms')).toBe(n)
      expect(parsed.count('2000ms')).toBe(n - 1)
      expect(xml.startsWith('<speak')).toBe(true)
      expect(xml.endsWith('</speak>')).toBe(true)
    }
  })

  test('voice order alternates Zofia (Polish) and Álvaro (Spanish, slow then normal)', () => {
    const parsed = analyzeSsml(buildLessonSsml(SAMPLE, 'azure'))
    parsed.voices.forEach((voice, i) => {
      expect(voice.getAttribute('name')).toBe(i % 2 === 0 ? 'pl-PL-ZofiaNeural' : 'es-ES-AlvaroNeural')
    })
    expect(parsed.prosodies.map((p) => p.getAttribute('rate'))).toEqual(['0.85', '1.0', '0.85', '1.0', '0.85', '1.0', '0.85', '1.0'])
    expect(parsed.voices[0]?.textContent).toBe('Dzień dobry')
    expect(parsed.prosodies[7]?.textContent).toBe('Trabajo en un banco.')
  })

  test('escapes special characters as text nodes', () => {
    const xml = buildLessonSsml([{ spanish: 'A & B <i>"x"</i>', polish: "Tom & Jerry's > <speak>" }], 'azure')
    const parsed = analyzeSsml(xml)
    expect(parsed.errors).toEqual([])
    expect(parsed.voices).toHaveLength(2)
    expect(parsed.prosodies[0]?.textContent).toBe('A & B <i>"x"</i>')
    expect(parsed.voices[0]?.textContent).toBe("Tom & Jerry's > <speak>")
    expect(xml).not.toContain('<i>')
  })

  test('custom profile changes only the namespace', () => {
    const azure = buildLessonSsml(SAMPLE, 'azure')
    const custom = buildLessonSsml(SAMPLE, 'custom')
    expect(custom.split('\n')[0]).toBe('<speak version="1.0" xmlns="http://w3.org" xml:lang="pl-PL">')
    expect(custom.replace('http://w3.org"', 'http://www.w3.org/2001/10/synthesis"')).toBe(azure)
  })

  test('escapeXml refuses illegal characters', () => {
    expect(() => escapeXml('a\u0001b')).toThrow()
  })
})
