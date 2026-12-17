import { describe, expect, test } from 'bun:test'
import { pickSpanishVoice } from './voice-selection'

describe('voice selection', () => {
  test('prefers es-ES, then any es-*, otherwise null', () => {
    expect(pickSpanishVoice([{ lang: 'es-MX', name: 'a' }, { lang: 'es_ES', name: 'b' }])?.name).toBe('b')
    expect(pickSpanishVoice([{ lang: 'en-US', name: 'a' }, { lang: 'es-US', name: 'c' }])?.name).toBe('c')
    expect(pickSpanishVoice([{ lang: 'pl-PL', name: 'a' }])).toBeNull()
    expect(pickSpanishVoice([])).toBeNull()
  })
})
