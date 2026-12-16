import { describe, expect, test } from 'bun:test'
import { checkAnswer, normalizeAnswer } from '../../src/modules/answers/answer-check'

const es = (answer: string, expected: string, variants: string[] = []) =>
  checkAnswer({ answer, giveUp: false, language: 'es', expected, variants })

describe('answer comparison', () => {
  test('ignores case, extra spaces and surrounding punctuation including ¿ and ¡', () => {
    expect(normalizeAnswer('  ¿Cómo   te LLAMAS?  ')).toBe('cómo te llamas')
    expect(es('cómo te llamas', '¿Cómo te llamas?').verdict).toBe('correct')
    expect(es('¡hola!', 'Hola').verdict).toBe('correct')
  })

  test('keeps meaningful inner characters', () => {
    expect(es('Hola que tal', 'Hola, ¿qué tal?').verdict).toBe('incorrect')
  })

  test('missing Spanish accents pass with a spelling note', () => {
    const result = es('veintiseis', 'veintiséis')
    expect(result.verdict).toBe('accent')
    expect(result.suggestedQuality).toBe(4)
    expect(result.expected).toBe('veintiséis')
    expect(es('manana', 'mañana').verdict).toBe('accent')
    expect(es('pinguino', 'pingüino').verdict).toBe('accent')
  })

  test('a real typo is not accepted', () => {
    const result = es('ventiseis', 'veintiséis')
    expect(result.verdict).toBe('incorrect')
    expect(result.suggestedQuality).toBe(2)
  })

  test('accent leniency applies only to Spanish answers', () => {
    expect(checkAnswer({ answer: 'dzien dobry', giveUp: false, language: 'pl', expected: 'Dzień dobry', variants: [] }).verdict).toBe(
      'incorrect',
    )
  })

  test('accepts known variants for the same question', () => {
    const result = checkAnswer({ answer: 'czekać', giveUp: false, language: 'pl', expected: 'mieć nadzieję', variants: ['czekać'] })
    expect(result).toMatchObject({ verdict: 'correct', matched: 'czekać' })
  })

  test('"Nie wiem" gives quality 0', () => {
    expect(checkAnswer({ answer: '', giveUp: true, language: 'es', expected: 'Hola', variants: [] })).toMatchObject({
      verdict: 'unknown',
      suggestedQuality: 0,
    })
  })

  test('empty answer is incorrect', () => {
    expect(es('  ', 'Hola').verdict).toBe('incorrect')
  })
})
