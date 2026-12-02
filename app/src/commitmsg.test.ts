import { describe, expect, it } from 'vitest'
import { commitLabel, joinMessage, splitMessage } from './commitmsg'

describe('summary and description', () => {
  it('round-trips, including leading blank lines in the description', () => {
    for (const [s, d] of [['fix', ''], ['fix', 'why\n\nmore'], ['fix', '\nspaced'], ['', 'only body']]) expect(splitMessage(joinMessage(s, d))).toEqual({ summary: s, description: d })
  })
  it('accepts a template without a blank line', () => expect(splitMessage('a\nb')).toEqual({ summary: 'a', description: 'b' }))
})

describe('commitLabel', () => {
  const base = { amend: false, staged: 0, unstaged: 0, summary: '' }
  it('says what is missing', () => {
    expect(commitLabel(base).label).toBe('Nothing to commit')
    expect(commitLabel({ ...base, unstaged: 2 }).label).toBe('Stage changes to commit')
    expect(commitLabel({ ...base, staged: 2 }).ready).toBe(false)
    expect(commitLabel({ ...base, staged: 1, summary: 'x' })).toEqual({ label: 'Commit changes to 1 file', ready: true })
    expect(commitLabel({ ...base, amend: true }).ready).toBe(true)
  })
})
