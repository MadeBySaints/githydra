import { describe, expect, it } from 'vitest'
import { hunkStarts, isImagePath, pairSideBySide, splitRemoteRef, windowRange, wordDiff } from './vxlogic'

describe('windowRange', () => {
  it('renders a window with overscan and keeps total height', () => {
    const w = windowRange(4000, 400, 40, 100000, 5)
    expect(w.start).toBe(95)
    expect(w.end).toBe(100 + 11 + 5)
    expect(w.padTop + (w.end - w.start) * 40 + w.padBottom).toBe(100000 * 40)
  })
  it('clamps at the ends and handles empty lists', () => {
    expect(windowRange(0, 400, 40, 3).end).toBe(3)
    expect(windowRange(1e9, 400, 40, 50).start).toBe(50)
    expect(windowRange(0, 400, 40, 0)).toEqual({ start: 0, end: 0, padTop: 0, padBottom: 0 })
  })
})

describe('wordDiff', () => {
  it('marks only the changed words', () => {
    const d = wordDiff('let total = a + b;', 'let total = a * b;')
    expect(d.a.filter(s => s.changed).map(s => s.text)).toEqual(['+'])
    expect(d.b.filter(s => s.changed).map(s => s.text)).toEqual(['*'])
    expect(d.a.map(s => s.text).join('')).toBe('let total = a + b;')
  })
  it('handles pure insertion', () => {
    const d = wordDiff('foo bar', 'foo big bar')
    expect(d.a.every(s => !s.changed)).toBe(true)
    expect(d.b.filter(s => s.changed).map(s => s.text).join('').trim()).toBe('big')
  })
})

describe('pairSideBySide', () => {
  const lines = [' ctx', '-old1', '-old2', '+new1', ' tail', '+added']
  it('parses hunk header starts', () => {
    expect(hunkStarts('@@ -10,4 +12,5 @@ fn x')).toEqual([10, 12])
    expect(hunkStarts('@@ -3 +4 @@')).toEqual([3, 4])
  })
  it('pairs deletions with additions and numbers lines', () => {
    const rows = pairSideBySide('@@ -10,4 +10,4 @@', lines)
    expect(rows).toHaveLength(5)
    expect(rows[1].left).toMatchObject({ text: 'old1', no: 11, idx: 1 })
    expect(rows[1].right).toMatchObject({ text: 'new1', no: 11, idx: 3 })
    expect(rows[2].left?.text).toBe('old2')
    expect(rows[2].right).toBeNull()
    expect(rows[4].left).toBeNull()
    expect(rows[4].right?.text).toBe('added')
  })
})

describe('misc', () => {
  it('detects images', () => { expect(isImagePath('a/b/Logo.PNG')).toBe(true); expect(isImagePath('a.ts')).toBe(false) })
  it('splits remote refs', () => { expect(splitRemoteRef('origin/feat/x')).toEqual({ remote: 'origin', branch: 'feat/x' }); expect(splitRemoteRef('main')).toBeNull() })
})

import { intraLine } from './vxlogic'
describe('intraLine', () => {
  it('pairs a deleted run with the following added run', () => {
    const m = intraLine([' c', '-a b', '-x', '+a c', ' d'])
    expect(m.get(1)?.filter(s => s.changed).map(s => s.text)).toEqual(['b'])
    expect(m.get(3)?.filter(s => s.changed).map(s => s.text)).toEqual(['c'])
    expect(m.has(2)).toBe(false)
  })
})
