import { describe, expect, test } from 'bun:test'
import { correctionIndex, shuffle, spreadSiblings } from '../../src/modules/sessions/session-queue'

describe('session queue rules', () => {
  test('failed card returns after three other cards', () => {
    expect(correctionIndex([10, 11, 12, 13, 14], 1)).toBe(3)
  })

  test('short queue: failed card goes to the end', () => {
    expect(correctionIndex([10, 11], 1)).toBe(2)
    expect(correctionIndex([], 1)).toBe(0)
  })

  test('avoids placing a card next to its reverse direction', () => {
    expect(correctionIndex([10, 11, 1, 13, 14], 1)).toBe(4)
  })

  test('spreads the two directions of a pair apart when possible', () => {
    const items = [1, 1, 2, 2, 3, 3]
    const spread = spreadSiblings(items, (x) => x)
    for (let i = 1; i < spread.length; i++) expect(spread[i]).not.toBe(spread[i - 1] as number)
    expect(spreadSiblings([7, 7], (x) => x)).toEqual([7, 7])
  })

  test('shuffle is deterministic with an injected random source', () => {
    const random = () => 0
    expect(shuffle([1, 2, 3, 4], random)).toEqual([2, 3, 4, 1])
  })
})
