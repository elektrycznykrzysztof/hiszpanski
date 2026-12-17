import { describe, expect, test } from 'bun:test'
import { AULA_COURSE } from '../../src/modules/course/course-catalog'
import { loadCourseItems, parseCourseData, partTitle, splitIntoParts } from '../../src/modules/course/course-data'

describe('Aula Internacional Plus 1 data', () => {
  test('covers exactly units 0–9 and every page lies inside its unit', async () => {
    const items = await loadCourseItems(AULA_COURSE)
    expect(AULA_COURSE.units.map((u) => u.unit)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect([...new Set(items.map((i) => i.unit))].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    for (const item of items) {
      const unit = AULA_COURSE.units.find((u) => u.unit === item.unit)
      expect(item.page).toBeGreaterThanOrEqual(unit?.firstPage ?? Infinity)
      expect(item.page).toBeLessThanOrEqual(unit?.lastPage ?? -Infinity)
    }
    expect(Math.max(...items.map((i) => i.page))).toBeLessThanOrEqual(139)
  })

  test('speech texts are clean Spanish: no slashes, brackets or labels; NFC', async () => {
    const items = await loadCourseItems(AULA_COURSE)
    for (const item of items.filter((i) => !i.needsReview)) {
      expect(item.speechText).not.toMatch(/[/()[\]]/u)
      expect(item.speechText).toBe(item.speechText.normalize('NFC'))
      expect(item.speechText).toBe(item.speechText.trim())
    }
    expect(items.some((i) => /[ñ¿¡ü]/u.test(i.spanish))).toBe(true)
  })

  test('positions are 1..n per unit', async () => {
    const items = await loadCourseItems(AULA_COURSE)
    for (const unit of AULA_COURSE.units) {
      const positions = items.filter((i) => i.unit === unit.unit).map((i) => i.position)
      expect(positions).toEqual(positions.map((_, i) => i + 1))
    }
  })

  test('rejects pages out of range, unknown units and grammar notation', () => {
    const { items, errors } = parseCourseData(
      ['# comment', '0|14|Hola|Cześć', '10|140|Hola|Cześć', '1|15|alto/a|wysoki', '1|15|alto|wysoki', '1|16|x/y|?||review'].join('\n'),
      AULA_COURSE,
    )
    expect(errors.map((e) => e.lineNumber)).toEqual([2, 3, 4])
    expect(items.map((i) => [i.spanish, i.needsReview])).toEqual([
      ['alto', false],
      ['x/y', true],
    ])
  })
})

describe('splitting units into lessons of at most 25 pairs', () => {
  const range = (n: number) => Array.from({ length: n }, (_, i) => i)

  test('fewest parts, sizes as even as possible, order kept', () => {
    expect(splitIntoParts(range(55), 25).map((p) => p.length)).toEqual([19, 18, 18])
    expect(splitIntoParts(range(25), 25).map((p) => p.length)).toEqual([25])
    expect(splitIntoParts(range(26), 25).map((p) => p.length)).toEqual([13, 13])
    expect(splitIntoParts(range(167), 25).map((p) => p.length)).toEqual([24, 24, 24, 24, 24, 24, 23])
    expect(splitIntoParts(range(55), 25).flat()).toEqual(range(55))
    expect(splitIntoParts([], 25)).toEqual([])
  })

  test('titles carry the part number only when a unit has several parts', () => {
    expect(partTitle('Día a día', 2, 3)).toBe('Día a día (2/3)')
    expect(partTitle('Día a día', 1, 1)).toBe('Día a día')
  })
})
