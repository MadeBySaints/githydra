import { describe, expect, it } from 'vitest'
import { activeCfgs, branchName, extractKeys, parseTrackers } from './trackerlogic'

describe('extractKeys', () => {
  it('finds unique keys in order', () => {
    expect(extractKeys('ABC-123: fix, relates to ENG-9 and ABC-123')).toEqual(['ABC-123', 'ENG-9'])
  })
  it('ignores lowercase, single letters and known non-issues', () => {
    expect(extractKeys('abc-1 A-1 UTF-8 SHA-256 plain text')).toEqual([])
  })
  it('handles brackets and digits in the project', () => {
    expect(extractKeys('[PROJ2-45] done')).toEqual(['PROJ2-45'])
  })
  it('does not match inside longer words', () => {
    expect(extractKeys('fooABC-12')).toEqual([])
  })
})

describe('branchName', () => {
  it('slugs the title', () => {
    expect(branchName('ABC-123', 'Fix the login bug!')).toBe('ABC-123-fix-the-login-bug')
  })
  it('strips accents and symbols', () => {
    expect(branchName('A1-2', 'Über  café — "quoted"')).toBe('A1-2-uber-cafe-quoted')
  })
  it('truncates on a word boundary', () => {
    const n = branchName('ABC-1', 'implement the extremely long and detailed feature description here', 30)
    expect(n.length).toBeLessThanOrEqual('ABC-1-'.length + 30)
    expect(n.endsWith('-')).toBe(false)
  })
  it('falls back to the key', () => {
    expect(branchName('ABC-1', '???')).toBe('ABC-1')
  })
})

describe('trackers storage', () => {
  it('parses and tolerates junk', () => {
    expect(parseTrackers('nope')).toEqual({})
    expect(parseTrackers(null)).toEqual({})
    const s = parseTrackers('{"jira":{"site":"a.atlassian.net","email":"a@b.c","enabled":true},"linear":{"enabled":false}}')
    expect(activeCfgs(s)).toEqual([{ kind: 'jira', site: 'a.atlassian.net', email: 'a@b.c' }])
  })
})
