import { describe, expect, it } from 'vitest'
import type { CommitRow } from './api'
import {
  buildMap, hash01, laneX, makeVel, mapExtent, mapSpacing, simulate, stepMap, MAP_ALPHA_MIN, MAP_LIMIT_DEFAULT,
  MAP_SPINE, spineY, type MapLayout,
} from './map'

const row = (id: string, parents: string[] = [], time = 0, lane = 0): CommitRow => ({
  id, short: id.slice(0, 7), summary: 's ' + id, body: '', author: 'Ada', time, refs: [],
  lane, pass: [], merge_in: [], from_above: false, to_parents: [], parents,
})

/** A straight history: each commit is the parent of the one above it. */
const line = (n: number) => Array.from({ length: n }, (_, i) => row('c' + i, i < n - 1 ? ['c' + (i + 1)] : [], n - i))

/** Run the layout to rest the same way the view does, one step per frame. */
function settle(layout: MapLayout) {
  const vel = makeVel(layout.nodes.length)
  let alpha = 1
  let steps = 0
  while (alpha > MAP_ALPHA_MIN && steps < 4000) {
    stepMap(layout, vel, alpha)
    alpha *= 0.94
    steps++
  }
  return { layout, steps }
}

describe('map input', () => {
  it('caps at the limit and counts the rest', () => {
    const rows = Array.from({ length: 20 }, (_, i) => row('c' + i, [], 100 - i))
    const m = buildMap(rows, 5)
    expect(m.nodes).toHaveLength(5)
    expect(m.total).toBe(20)
    expect(m.nodes[0].id).toBe('c0')
  })

  it('links a commit to a parent that is on the map', () => {
    const m = buildMap([row('b', ['a']), row('a', [])])
    expect(m.edges).toEqual([{ a: 'b', b: 'a' }])
  })

  it('drops a link to a parent outside the page instead of dangling it', () => {
    const m = buildMap([row('b', ['gone']), row('a', [])])
    expect(m.edges).toHaveLength(0)
  })

  it('gives every commit its own row, newest lowest', () => {
    const m = buildMap(line(6))
    expect(m.nodes.map(n => n.row)).toEqual([0, 1, 2, 3, 4, 5])
    expect(m.nodes[0].y).toBeGreaterThan(m.nodes[5].y)
    expect(m.nodes[0].y - m.nodes[1].y).toBeCloseTo(MAP_SPINE, 5)
    expect(spineY(0, 6)).toBe(5 * MAP_SPINE)
  })
})

describe('hash', () => {
  it('is stable and inside the unit interval', () => {
    const a = hash01('deadbeef'), b = hash01('deadbeef')
    expect(a).toBe(b)
    expect(a).toBeGreaterThanOrEqual(0)
    expect(a).toBeLessThan(1)
    expect(hash01('deadbeee')).not.toBe(a)
  })
})

describe('time spine', () => {
  it('does not fold a straight history', () => {
    const { layout } = settle(buildMap(line(300), 300))
    // One row per commit, nothing sideways: the whole point of the spine.
    for (const n of layout.nodes) expect(Math.abs(n.x)).toBeLessThan(3)
    const ys = layout.nodes.map(n => n.y)
    for (let i = 1; i < ys.length; i++) expect(ys[i]).toBeLessThan(ys[i - 1])
  })

  it('keeps every commit on its own cell after a disturbance', () => {
    const rows = line(60).map((r, i) => (i % 6 === 0 && i < 55 ? { ...r, parents: [...(r.parents ?? []), 'c' + (i + 3)] } : r))
    const lay = buildMap(rows, 80)
    // Shove the whole map around the way a drag and the intro unfold do.
    for (const nd of lay.nodes) { nd.x = nd.x * 0.3 + (hash01(nd.id) - 0.5) * 200; nd.y += 40 }
    const { layout } = settle(lay)
    const n = layout.nodes.length
    for (const nd of layout.nodes) {
      expect(nd.x).toBeCloseTo(laneX(nd.lane), 3)
      expect(nd.y).toBeCloseTo(spineY(nd.row, n), 3)
    }
  })

  it('settles, stays finite and stops', () => {
    const lay = buildMap(line(300), 300)
    for (const nd of lay.nodes) nd.x = 120
    const { layout, steps } = settle(lay)
    expect(steps).toBeLessThan(200)
    for (const n of layout.nodes) {
      expect(Number.isFinite(n.x)).toBe(true)
      expect(Number.isFinite(n.y)).toBe(true)
    }
  })

  it('is deterministic: the same history gives the same picture', () => {
    const a = settle(buildMap(line(40), 40)).layout
    const b = settle(buildMap(line(40), 40)).layout
    expect(a.nodes.map(n => [n.x, n.y])).toEqual(b.nodes.map(n => [n.x, n.y]))
  })

  it('gives branches sideways room instead of stacking them', () => {
    // A merge every five commits, each pulling a side branch three rows down.
    const rows: CommitRow[] = []
    for (let i = 0; i < 120; i++) {
      const parents = i < 119 ? ['c' + (i + 1)] : []
      if (i % 5 === 0 && i < 110) parents.push('b' + i)
      rows.push(row('c' + i, parents, 300 - i, 0))
      if (i % 5 === 0 && i < 110) rows.push(row('b' + i, [], 300 - i + 0.5, 1))
    }
    const { layout } = settle(buildMap(rows, 200))
    // Branches sit in their own column beside the spine.
    const cols = [...new Set(layout.nodes.map(n => Math.round(n.x)))]
    expect(cols.length).toBeGreaterThan(1)
    expect(Math.max(...layout.nodes.map(n => Math.abs(n.x)))).toBeGreaterThan(laneX(1) * 0.8)
    const { minPair } = mapSpacing(layout)
    expect(minPair).toBeGreaterThan(MAP_SPINE * 0.5)
  })

  it('draws every link between the two cells it joins', () => {
    // A long merge edge is long because the two commits are that far apart in history; the point
    // is that the layout does not add a detour of its own.
    const rows = line(40).map((r, i) => (i % 7 === 0 && i < 34 ? { ...r, parents: [...(r.parents ?? []), 'c' + (i + 5)] } : r))
    const { layout } = settle(buildMap(rows, 40))
    const at = new Map(layout.nodes.map(n => [n.id, n]))
    for (const e of layout.edges) {
      const a = at.get(e.a)!, b = at.get(e.b)!
      const want = Math.hypot((a.row - b.row) * MAP_SPINE, laneX(a.lane) - laneX(b.lane))
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeCloseTo(want, 3)
    }
  })

  it('pulls a displaced commit back to its column, but never moves a pinned one', () => {
    const lay = buildMap(line(20), 20)
    const vel = makeVel(20)
    lay.nodes[3].x = 90
    stepMap(lay, vel, 1)
    expect(lay.nodes[3].x).toBeLessThan(90)

    const pinned = buildMap(line(20), 20)
    pinned.pinned = new Set([pinned.nodes[3].id])
    const pvel = makeVel(20)
    pinned.nodes[3].x = 90
    stepMap(pinned, pvel, 1)
    expect(pinned.nodes[3].x).toBe(90)
  })

  it('reports the drawn extent', () => {
    const layout = simulate(buildMap(line(10)))
    const e = mapExtent(layout)
    expect(e.maxX).toBeGreaterThanOrEqual(e.minX)
    expect(e.maxY).toBeGreaterThanOrEqual(e.minY)
    expect(mapExtent({ nodes: [], edges: [], total: 0 })).toEqual({ minX: 0, maxX: 1, minY: 0, maxY: 1 })
  })

  it('handles an empty history', () => {
    const empty = buildMap([], MAP_LIMIT_DEFAULT)
    expect(simulate(empty).nodes).toHaveLength(0)
    expect(simulate(empty).total).toBe(0)
  })
})
