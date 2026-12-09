import { describe, expect, it } from 'vitest'
import type { CommitRow } from './api'
import { buildMap, hash01, mapExtent, simulate, MAP_LIMIT_DEFAULT } from './map'

const row = (id: string, parents: string[] = [], time = 0, lane = 0): CommitRow => ({
  id, short: id.slice(0, 7), summary: 's ' + id, body: '', author: 'Ada', time, refs: [],
  lane, pass: [], merge_in: [], from_above: false, to_parents: [], parents,
})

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

describe('force layout', () => {
  // root → a → b → c, all in a line
  const rows = [row('c', ['b'], 4), row('b', ['a'], 3), row('a', ['root'], 2), row('root', [], 1)]
  const layout = simulate(buildMap(rows, 10), { iters: 60, width: 800, height: 600 })

  it('keeps every node on the canvas with finite coordinates', () => {
    for (const n of layout.nodes) {
      expect(Number.isFinite(n.x)).toBe(true)
      expect(Number.isFinite(n.y)).toBe(true)
      expect(n.x).toBeGreaterThanOrEqual(0)
      expect(n.x).toBeLessThanOrEqual(800)
      expect(n.y).toBeGreaterThanOrEqual(0)
      expect(n.y).toBeLessThanOrEqual(600)
    }
  })

  it('is deterministic: the same input gives the same picture', () => {
    const again = simulate(buildMap(rows, 10), { iters: 60, width: 800, height: 600 })
    expect(again.nodes.map(n => [Math.round(n.x), Math.round(n.y)]))
      .toEqual(layout.nodes.map(n => [Math.round(n.x), Math.round(n.y)]))
  })

  it('keeps older commits above newer ones on average', () => {
    const byTime = [...layout.nodes].sort((a, b) => a.time - b.time)
    const oldMean = byTime.slice(0, 2).reduce((s, n) => s + n.y, 0) / 2
    const newMean = byTime.slice(-2).reduce((s, n) => s + n.y, 0) / 2
    expect(oldMean).toBeLessThan(newMean)
  })

  it('reports the drawn extent', () => {
    const e = mapExtent(layout)
    expect(e.maxX).toBeGreaterThanOrEqual(e.minX)
    expect(e.maxY).toBeGreaterThanOrEqual(e.minY)
    expect(mapExtent({ nodes: [], edges: [], total: 0 })).toEqual({ minX: 0, maxX: 1, minY: 0, maxY: 1 })
  })

  it('handles an empty history', () => {
    const empty = buildMap([], MAP_LIMIT_DEFAULT)
    expect(simulate(empty).nodes).toHaveLength(0)
  })
})
