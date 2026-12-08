import { describe, expect, it } from 'vitest'
import { dropIndex, reorder } from './tabbar'

const tabs = ['a', 'b', 'c', 'd']

describe('reorder', () => {
  it('moves a tab forwards', () => {
    expect(reorder(tabs, 0, 2)).toEqual(['b', 'c', 'a', 'd'])
  })
  it('moves a tab backwards', () => {
    expect(reorder(tabs, 3, 1)).toEqual(['a', 'd', 'b', 'c'])
  })
  it('leaves the list alone for a no-op or a bad index', () => {
    expect(reorder(tabs, 2, 2)).toBe(tabs)
    expect(reorder(tabs, -1, 2)).toBe(tabs)
    expect(reorder(tabs, 1, 9)).toBe(tabs)
  })
  it('keeps every tab exactly once', () => {
    const moved = reorder(tabs, 1, 3)
    expect([...moved].sort()).toEqual([...tabs].sort())
  })
})

describe('dropIndex', () => {
  it('lands before or after the hovered tab', () => {
    expect(dropIndex(0, 2, false)).toBe(1)
    expect(dropIndex(0, 2, true)).toBe(2)
    expect(dropIndex(3, 1, false)).toBe(1)
    expect(dropIndex(3, 1, true)).toBe(2)
  })
  it('reorders the same way it reports', () => {
    expect(reorder(tabs, 0, dropIndex(0, 2, false))).toEqual(['b', 'a', 'c', 'd'])
    expect(reorder(tabs, 0, dropIndex(0, 3, true))).toEqual(['b', 'c', 'd', 'a'])
  })
})
