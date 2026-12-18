import { describe, expect, test } from 'bun:test'
import { draftError, sameDraft } from './word-form'

describe('word form', () => {
  test('both sides are required', () => {
    expect(draftError({ spanish: ' ', polish: '' })).toContain('hiszpańsku i tłumaczenie')
    expect(draftError({ spanish: 'la playa', polish: '  ' })).toBe('Wpisz tłumaczenie po polsku.')
    expect(draftError({ spanish: '', polish: 'plaża' })).toBe('Wpisz słowo lub zwrot po hiszpańsku.')
    expect(draftError({ spanish: '¿Qué tal?', polish: 'Co słychać?' })).toBeNull()
  })

  test('extra spaces do not count as a change', () => {
    expect(sameDraft({ spanish: ' la  playa', polish: 'plaża ' }, { spanish: 'la playa', polish: 'plaża' })).toBe(true)
    expect(sameDraft({ spanish: 'la playa', polish: 'plaza' }, { spanish: 'la playa', polish: 'plaża' })).toBe(false)
  })
})
