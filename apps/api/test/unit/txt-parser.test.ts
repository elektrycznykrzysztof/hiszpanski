import { describe, expect, test } from 'bun:test'
import { decodeUtf8, InvalidEncodingError, parsePairLine, parsePairs } from '../../src/modules/import/txt-parser'

describe('TXT parser', () => {
  test('parses the sample file preserving spelling and order', () => {
    const lines = parsePairs('Buenos días - Dzień dobry\n¿Cómo te llamas? - Jak masz na imię?\n')
    expect(lines.map((l) => [l.spanish, l.polish, l.error])).toEqual([
      ['Buenos días', 'Dzień dobry', null],
      ['¿Cómo te llamas?', 'Jak masz na imię?', null],
    ])
  })

  test('handles BOM, CRLF and blank lines with physical line numbers', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('Hola - Cześć\r\n\r\n  \r\nAdiós - Do widzenia\r\n')])
    const lines = parsePairs(decodeUtf8(bytes))
    expect(lines.map((l) => [l.lineNumber, l.spanish, l.polish])).toEqual([
      [1, 'Hola', 'Cześć'],
      [4, 'Adiós', 'Do widzenia'],
    ])
  })

  test('splits only at the first spaced dash; hyphens inside words stay', () => {
    expect(parsePairLine('mal-educado - źle wychowany - niegrzeczny', 1)).toMatchObject({
      spanish: 'mal-educado',
      polish: 'źle wychowany - niegrzeczny',
    })
    expect(parsePairLine('el fin de semana – weekend', 1)).toMatchObject({ spanish: 'el fin de semana', polish: 'weekend' })
    expect(parsePairLine('la casa\t—\tdom', 1)).toMatchObject({ spanish: 'la casa', polish: 'dom' })
  })

  test('reports missing separator and empty sides with the line number', () => {
    const lines = parsePairs('Hola - Cześć\nsin separador\n - pusta\nAdiós -  ')
    expect(lines.map((l) => [l.lineNumber, l.error])).toEqual([
      [1, null],
      [2, 'Brak separatora „ - ” otoczonego spacjami'],
      [3, 'Pusta strona hiszpańska'],
      [4, 'Pusta strona polska'],
    ])
    expect(parsePairLine('Adiós -  x', 9).error).toBeNull()
    expect(parsePairLine('Adiós -   ', 9).error).toBe('Pusta strona polska')
  })

  test('rejects characters that are illegal in XML', () => {
    expect(parsePairLine('Hola\u0007 - Cześć', 1).error).toContain('U+0007')
    expect(parsePairLine('Hola - Cze￾ść', 1).error).toContain('U+FFFE')
  })

  test('rejects invalid UTF-8', () => {
    expect(() => decodeUtf8(new Uint8Array([0x48, 0xc3, 0x28]))).toThrow(InvalidEncodingError)
  })

  test('keeps hyphen without surrounding spaces as part of the text', () => {
    expect(parsePairLine('e-mail', 1).error).not.toBeNull()
    expect(parsePairLine('correo-e - e-mail', 1)).toMatchObject({ spanish: 'correo-e', polish: 'e-mail' })
  })
})
