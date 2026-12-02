import { describe, expect, it } from 'vitest'
import { statBar } from './statlogic'

describe('statBar', () => {
  it('is empty without changes', () => expect(statBar(0, 0)).toEqual([0, 0]))
  it('grows with size but stays bounded', () => {
    const small = statBar(3, 0), big = statBar(100000, 0)
    expect(small[0]).toBeLessThan(big[0])
    expect(big[0]).toBe(54)
  })
  it('keeps a sliver for the minor side', () => {
    expect(statBar(1000, 1)[1]).toBeGreaterThanOrEqual(2)
    expect(statBar(1, 1000)[0]).toBeGreaterThanOrEqual(2)
  })
})
