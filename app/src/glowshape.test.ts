import { describe, expect, it } from 'vitest'
import { branchPoints, joinPoints, ribbon } from './glowshape'
import { LANE_W, PAD, laneX } from './graphshape'

const pairs = (d: string) => d.replace(/^M/, '').replace(/Z$/, '').split('L').map(s => s.split(' ').map(Number))

describe('glow geometry', () => {
  it('branches from the node centre and lands on the child lane', () => {
    const h = 40
    const pts = branchPoints(0, 2, h)
    expect(pts[0]).toEqual({ x: laneX(0), y: h / 2 })
    expect(pts[pts.length - 1]).toEqual({ x: laneX(2), y: h })
    // the sampled bend never overshoots the two lanes, and never goes above the node
    for (const p of pts) {
      expect(p.x).toBeGreaterThanOrEqual(laneX(0))
      expect(p.x).toBeLessThanOrEqual(laneX(2))
      expect(p.y).toBeGreaterThanOrEqual(h / 2)
      expect(p.y).toBeLessThanOrEqual(h)
    }
  })

  it('joins from the row above into the node', () => {
    const h = 40
    const pts = joinPoints(2, 0, h)
    expect(pts[0]).toEqual({ x: laneX(2), y: 0 })
    expect(pts[pts.length - 1]).toEqual({ x: laneX(0), y: h / 2 })
    expect(laneX(2) - laneX(0)).toBe(LANE_W * 2)
    expect(laneX(0)).toBe(PAD)
  })

  it('draws a straight lane at one constant width', () => {
    const pts = [{ x: 20, y: 0 }, { x: 20, y: 40 }]
    const [r0, r1, l1, l0] = pairs(ribbon(pts, { halfW: 4 }))
    expect(r0).toEqual([24, 0])
    expect(r1).toEqual([24, 40])
    expect(l1).toEqual([16, 40])
    expect(l0).toEqual([16, 0])
  })

  it('narrows into the node at a tapered end and is full width a ramp away', () => {
    const pts = [{ x: 20, y: 0 }, { x: 20, y: 40 }]
    const p = pairs(ribbon(pts, { halfW: 4, taperEnd: true, minW: 0.25, ramp: 10 }))
    const n = p.length / 2
    const widthAt = (y: number) => {
      const pair = p.find(q => q[1] === y)
      if (!pair) throw new Error('no point at y ' + y)
      const right = Math.max(...p.filter(q => q[1] === y).map(q => q[0]))
      return (right - 20) * 2
    }
    // 4 px half-width is 8 wide; a quarter of that is 2
    expect(widthAt(0)).toBeCloseTo(8)
    expect(widthAt(40)).toBeCloseTo(2)
    expect(n).toBe(2)
  })

  it('stops exactly on the row edge so neighbouring rows abut, not overlap', () => {
    const pts = [{ x: 20, y: 0 }, { x: 20, y: 40 }]
    const p = pairs(ribbon(pts, { halfW: 4 }))
    expect(Math.min(...p.map(q => q[1]))).toBe(0)
    expect(Math.max(...p.map(q => q[1]))).toBe(40)
  })

  it('stops on the node when a segment starts there', () => {
    const pts = [{ x: 20, y: 20 }, { x: 20, y: 40 }]
    const p = pairs(ribbon(pts, { halfW: 4 }))
    expect(Math.min(...p.map(q => q[1]))).toBe(20)
    expect(Math.max(...p.map(q => q[1]))).toBe(40)
  })
})
