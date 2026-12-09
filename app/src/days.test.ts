import { describe, expect, it } from 'vitest'
import type { CommitRow } from './api'
import { dayKey, dayLabel, daySections, entryOffsets, windowEntries } from './days'

const at = (y: number, m: number, d: number, h = 12) => Math.floor(new Date(y, m - 1, d, h).getTime() / 1000)

const row = (id: string, time: number): CommitRow => ({
  id, short: id.slice(0, 7), summary: id, body: '', author: 'Ada', time,
  refs: [], lane: 0, pass: [], merge_in: [], from_above: false, to_parents: [],
})

describe('day labels', () => {
  const now = new Date(2026, 11, 8, 15).getTime()
  it('groups by the local calendar day', () => {
    expect(dayKey(at(2026, 12, 8, 23))).toBe(dayKey(at(2026, 12, 8, 1)))
    expect(dayKey(at(2026, 12, 8))).not.toBe(dayKey(at(2026, 12, 7)))
  })
  it('says Today and Yesterday, then names the day', () => {
    expect(dayLabel(at(2026, 12, 8, 9), now)).toBe('Today')
    expect(dayLabel(at(2026, 12, 7, 9), now)).toBe('Yesterday')
    expect(dayLabel(at(2026, 12, 3, 9), now)).toBe('Thu 3 Dec')
    expect(dayLabel(at(2025, 12, 3, 9), now)).toBe('Wed 3 Dec 2025')
  })
})

describe('day sections', () => {
  it('inserts one header per local day and counts its commits', () => {
    const rows = [row('a', at(2026, 12, 8, 18)), row('b', at(2026, 12, 8, 9)), row('c', at(2026, 12, 7, 22))]
    const e = daySections(rows, new Date(2026, 11, 8, 20).getTime())
    expect(e.map(x => x.t)).toEqual(['day', 'row', 'row', 'day', 'row'])
    const heads = e.filter(x => x.t === 'day')
    expect(heads.map(h => (h as { count: number }).count)).toEqual([2, 1])
    expect(e.filter(x => x.t === 'row').map(x => (x as { row: CommitRow }).row.id)).toEqual(['a', 'b', 'c'])
  })
  it('has a stable key per day section', () => {
    const e = daySections([row('a', at(2026, 12, 8))])
    expect(e[0].key).toBe('d2026-12-08')
  })
})

describe('mixed-height windowing', () => {
  const entries = daySections([
    row('a', at(2026, 12, 8, 18)), row('b', at(2026, 12, 8, 17)),
    row('c', at(2026, 12, 7, 18)),
  ])
  // day header 24, row 40
  const { off, total } = entryOffsets(entries, 40, 24)

  it('builds cumulative offsets', () => {
    expect(off.slice(0, 5)).toEqual([0, 24, 64, 104, 128])
    expect(total).toBe(168)
  })
  it('windows by pixel position, not index', () => {
    const w = windowEntries(off, 120, 80, 0)
    expect(w.padTop).toBe(off[w.start])
    expect(w.end).toBeGreaterThan(w.start)
    expect(w.padTop + (off[w.end] - off[w.start]) + w.padBottom).toBe(total)
  })
  it('clamps at both ends', () => {
    expect(windowEntries(off, 0, 1e6, 4)).toMatchObject({ start: 0, end: entries.length, padTop: 0, padBottom: 0 })
    const bottom = windowEntries(off, total, 1, 0)
    expect(bottom.end).toBe(entries.length)
    expect(bottom.padBottom).toBe(0)
  })
})
