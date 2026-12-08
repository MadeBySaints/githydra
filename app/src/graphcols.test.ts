import { describe, expect, it } from 'vitest'
import {
  clampCol, DEFAULT_COLS, DEFAULT_FIELDS, GRAPH_COL_DEFS, layoutGraph, sanitizeCols, sanitizeFields,
} from './graphcols'

describe('clampCol', () => {
  it('keeps widths inside the per-column bounds', () => {
    expect(clampCol('refs', 5)).toBe(90)
    expect(clampCol('refs', 9999)).toBe(420)
    expect(clampCol('sha', 80)).toBe(80)
  })
  it('rounds and ignores bad numbers', () => {
    expect(clampCol('refs', 210.6)).toBe(211)
    expect(clampCol('author', Number.NaN)).toBe(DEFAULT_COLS.author)
  })
  it('has ordered bounds for every column', () => {
    for (const d of GRAPH_COL_DEFS) expect(d.min).toBeLessThan(d.max)
  })
})

describe('sanitize', () => {
  it('fills settings written before this feature existed', () => {
    expect(sanitizeCols(undefined)).toEqual(DEFAULT_COLS)
    expect(sanitizeCols({ refs: 300 })).toEqual({ ...DEFAULT_COLS, refs: 300 })
    expect(sanitizeFields(undefined)).toEqual(DEFAULT_FIELDS)
  })
  it('drops junk values and keeps Branch / Tag enabled', () => {
    expect(sanitizeCols({ refs: 'wide', sha: 10 })).toEqual({ ...DEFAULT_COLS, sha: 46 })
    expect(sanitizeFields({ sha: false, refs: false, author: 'yes' })).toEqual({ ...DEFAULT_FIELDS, sha: false })
  })
})

describe('layoutGraph', () => {
  const cols = DEFAULT_COLS

  it('draws every field on a wide panel, with the lane column and the flexible message', () => {
    const l = layoutGraph(cols, DEFAULT_FIELDS, 82, 1400)
    expect(l.hidden).toEqual([])
    expect(l.template).toBe('210px 82px minmax(160px, 1fr) 140px 88px 62px 70px')
  })

  it('omits the lane column while searching', () => {
    const l = layoutGraph(cols, DEFAULT_FIELDS, 0, 1400)
    expect(l.template).toBe('210px minmax(160px, 1fr) 140px 88px 62px 70px')
  })

  it('respects the user toggles', () => {
    const l = layoutGraph(cols, { ...DEFAULT_FIELDS, author: false, sha: false }, 82, 1400)
    expect(l.hidden).toEqual(['author', 'sha'])
    expect(l.template).toBe('210px 82px minmax(160px, 1fr) 88px 70px')
  })

  it('drops SHA, then Author, then Changes as the panel narrows', () => {
    const at = (w: number) => layoutGraph(cols, DEFAULT_FIELDS, 82, w).hidden
    expect(at(1400)).toEqual([])
    expect(at(760)).toEqual(['author', 'sha'])
    expect(at(600)).toEqual(['author', 'stat', 'sha'])
  })

  it('still fits when the user widens the columns', () => {
    const wide = { ...DEFAULT_COLS, refs: 420, author: 240, stat: 160 }
    expect(layoutGraph(wide, DEFAULT_FIELDS, 82, 900).hidden).toEqual(['author', 'stat', 'sha'])
  })

  it('does not auto-hide before the panel has been measured', () => {
    expect(layoutGraph(cols, DEFAULT_FIELDS, 82, 0).hidden).toEqual([])
  })
})
