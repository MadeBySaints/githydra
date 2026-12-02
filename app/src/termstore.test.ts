import { describe, expect, it } from 'vitest'
import { addTab, append, closeTab, getTerms, MAX_LINES, remember } from './termstore'

describe('terminal tabs', () => {
  it('adds, selects and closes tabs but keeps the output tab', () => {
    let t = addTab(addTab(getTerms('r'), 'r', 'Shell'), 'w', 'Shell')
    expect(t.active).toBe(2)
    t = closeTab(t, 2)
    expect([t.active, t.tabs.length]).toEqual([1, 2])
    expect(closeTab(t, 0)).toBe(t)
  })
  it('caps lines and keeps recent commands once', () => {
    let t = getTerms('r')
    for (let i = 0; i < MAX_LINES + 5; i++) t = append(t, 0, String(i))
    expect(t.tabs[0].lines).toHaveLength(MAX_LINES)
    t = remember(remember(remember(t, 0, 'a'), 0, 'b'), 0, 'a')
    expect(t.tabs[0].history).toEqual(['b', 'a'])
  })
})
