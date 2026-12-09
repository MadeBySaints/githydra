import { describe, expect, it } from 'vitest'
import type { CommitRow } from './api'
import { peopleLanes, rankAuthors } from './people'

const row = (id: string, author: string, parents: string[] = []): CommitRow => ({
  id, short: id.slice(0, 7), summary: id, body: '', author, time: 0, refs: [],
  lane: 0, pass: [], merge_in: [], from_above: false, to_parents: [], parents,
})

describe('ranking authors', () => {
  it('counts commits, busiest first', () => {
    const r = rankAuthors([row('a', 'Ada'), row('b', 'Ada'), row('c', 'Grace')])
    expect(r.map(x => x.author)).toEqual(['Ada', 'Grace'])
    expect(r[0].n).toBe(2)
  })
})

describe('people lanes', () => {
  // Ada wrote c1, which is Grace's parent, so the handoff runs from Ada's lane into Grace's.
  const rows = [
    row('c3', 'Grace', ['c2']),
    row('c2', 'Ada', ['c1']),
    row('c1', 'Grace', []),
  ]

  it('gives every author a lane and draws their rail through every row', () => {
    const p = peopleLanes(rows)
    expect(p.authors).toEqual(['Grace', 'Ada'])
    const [g, a] = p.rows
    expect(g.lane).toBe(0)
    expect(a.lane).toBe(1)
    // the other author's rail is carried through each row
    expect(g.pass).toEqual([1])
    expect(a.pass).toEqual([0])
    expect(g.from_above && a.from_above).toBe(true)
  })

  it('hands off to the parent author and keeps its own rail going', () => {
    const p = peopleLanes(rows)
    // Ada's commit has a parent by Grace: own lane first, then the handoff lane
    expect(p.rows[1].to_parents).toEqual([1, 0])
    // Grace's last commit has no parent in the page, so only her rail continues
    expect(p.rows[2].to_parents).toEqual([0])
  })

  it('never invents a line to a parent it cannot see', () => {
    const p = peopleLanes([row('x', 'Ada', ['not-in-page'])])
    expect(p.rows[0].to_parents).toEqual([0])
  })

  it('does not repeat a lane when several parents share an author', () => {
    const p = peopleLanes([
      row('m', 'Ada', ['p1', 'p2']),
      row('p1', 'Grace', []),
      row('p2', 'Grace', []),
    ])
    expect(p.rows[0].to_parents).toEqual([1, 0])
  })

  it('folds the tail of a long author list into one shared lane', () => {
    const many = Array.from({ length: 12 }, (_, i) => row('r' + i, 'A' + String(i).padStart(2, '0')))
    const p = peopleLanes(many, 8)
    expect(p.authors).toHaveLength(8)
    expect(p.folded).toBe(true)
    // A11 is outside the top eight and lands in the last lane
    expect(p.rows[11].lane).toBe(7)
    expect(p.rows[0].lane).toBe(0)
  })

  it('does not report folding when everyone fits', () => {
    expect(peopleLanes(rows).folded).toBe(false)
  })
})
