import { describe, expect, it } from 'vitest'
import { branchPath, glidePoints, glideSlice, joinGlidePoints, joinPath, laneColor, laneX, polyline } from './graphshape'

describe('graph geometry', () => {
  it('turns toward the target lane in both directions', () => {
    expect(branchPath(0, 1, 40)).toBe(`M${laneX(0)} 20H${laneX(1) - 9}Q${laneX(1)} 20 ${laneX(1)} 29V40`)
    expect(branchPath(1, 0, 40)).toContain(`H${laneX(0) + 9}`)
    expect(joinPath(2, 0, 30)).toBe(`M${laneX(2)} 0V6Q${laneX(2)} 15 ${laneX(2) - 9} 15H${laneX(0)}`)
  })
  it('cycles the lane colours', () => {
    expect(laneColor(0)).toBe(laneColor(10))
    expect(laneColor(3)).toBe('var(--lane-3)')
  })
})

describe('glide corners', () => {
  const h = 40

  it('leaves and arrives vertically, so the glow runs through the bend', () => {
    const pts = glidePoints(0, 1, h)
    expect(pts[0].x).toBeCloseTo(laneX(0), 2)
    expect(pts[pts.length - 1].x).toBeCloseTo(laneX(1), 2)
    // vertical tangents: the first and last run of points barely move sideways
    expect(Math.abs(pts[1].x - pts[0].x)).toBeLessThan(1.5)
    expect(Math.abs(pts[pts.length - 1].x - pts[pts.length - 2].x)).toBeLessThan(1.5)
  })

  it('runs from the node down to the bottom of its row in one span', () => {
    const pts = glidePoints(0, 2, h, 1)
    expect(pts[0].y).toBeCloseTo(h / 2, 2)
    expect(pts[pts.length - 1].y).toBeCloseTo(h, 2)
  })

  it('borrows rows: a two-row glide ends two rows down', () => {
    const pts = glidePoints(0, 4, h, 2)
    expect(pts[pts.length - 1].y).toBeCloseTo(2 * h, 2)
    expect(pts.some(p => p.y > h && p.y < 2 * h)).toBe(true)
  })

  it('slices a borrowed glide into one piece per row, each starting and ending on an edge', () => {
    const first = glideSlice(0, 4, h, 2, 0)
    const second = glideSlice(0, 4, h, 2, 1)
    expect(first[0].y).toBeCloseTo(h / 2, 2)
    expect(first[first.length - 1].y).toBeCloseTo(h, 2)
    expect(second[0].y).toBeCloseTo(0, 2)
    expect(second[second.length - 1].y).toBeCloseTo(h, 2)
    // the two slices meet at the row edge without a sideways step
    expect(second[0].x).toBeCloseTo(first[first.length - 1].x, 2)
  })

  it('joins from above into the node', () => {
    const pts = joinGlidePoints(2, 0, h)
    expect(pts[0]).toEqual({ x: laneX(2), y: 0 })
    expect(pts[pts.length - 1].x).toBeCloseTo(laneX(0), 2)
    expect(pts[pts.length - 1].y).toBeCloseTo(h / 2, 2)
  })

  it('writes the same shape as a path string', () => {
    expect(polyline([{ x: 1, y: 2 }, { x: 3, y: 4 }])).toBe('M1 2L3 4')
  })
})
