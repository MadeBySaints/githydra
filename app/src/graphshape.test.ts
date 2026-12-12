import { describe, expect, it } from 'vitest'
import { branchPath, glidePoints, glideRows, glideSlice, glideTight, joinGlidePoints, joinPath, LANES_PER_ROW, laneColor, laneX, polyline, type Pt } from './graphshape'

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
  /** The angle the bend takes, measured from vertical, in degrees. */
  const angle = (d: number) => {
    const pts = glidePoints(0, d, h)
    const bend = pts.find(p => Math.abs(p.x - laneX(d)) < 0.011)!
    return Math.atan2(Math.abs(bend.x - laneX(0)), bend.y - h / 2) * 180 / Math.PI
  }

  it('leaves and arrives vertically, so the glow runs through the bend', () => {
    const pts = glidePoints(0, 1, h)
    expect(pts[0].x).toBeCloseTo(laneX(0), 2)
    expect(pts[pts.length - 1].x).toBeCloseTo(laneX(1), 2)
    // vertical tangents: the first and last run of points barely move sideways
    expect(Math.abs(pts[1].x - pts[0].x)).toBeLessThan(1.5)
    expect(Math.abs(pts[pts.length - 1].x - pts[pts.length - 2].x)).toBeLessThan(1.5)
  })

  it('takes one lane per half row for every hop width', () => {
    const target = Math.atan2(2 * (laneX(1) - laneX(0)), h) * 180 / Math.PI
    for (let d = 1; d <= 9; d++) expect(angle(d)).toBeCloseTo(target, 1)
    expect(LANES_PER_ROW).toBe(2)
  })

  it('asks for a row per two lanes of travel, one lane still fitting its own row', () => {
    expect(glideRows(1)).toBe(1)
    expect(glideRows(2)).toBe(2)
    expect(glideRows(3)).toBe(2)
    expect(glideRows(4)).toBe(3)
    expect(glideRows(9)).toBe(5)
  })

  it('lands on the bottom edge of the rows it borrowed', () => {
    const last = (d: number) => glidePoints(0, d, h).at(-1)!
    expect(last(1).y).toBeCloseTo(h, 2)
    // an odd hop finishes the bend on the edge, an even one has half a row of lane left
    expect(last(3).y).toBeCloseTo(2 * h, 2)
    expect(last(2).y).toBeCloseTo(2 * h, 2)
    expect(last(4).y).toBeCloseTo(3 * h, 2)
  })

  it('runs straight down in the new lane when an even hop has room left over', () => {
    const pts = glidePoints(0, 2, h)
    const bend = pts.findIndex(p => Math.abs(p.x - laneX(2)) < 0.011)
    expect(pts[bend].y).toBeCloseTo(1.5 * h, 2)
    for (const p of pts.slice(bend)) expect(p.x).toBeCloseTo(laneX(2), 2)
    expect(pts.at(-1)!.y).toBeCloseTo(2 * h, 2)
  })

  it('slices a borrowed glide into one piece per row, each starting and ending on an edge', () => {
    const k = glideRows(4)
    const pieces = Array.from({ length: k }, (_, i) => glideSlice(0, 4, h, k, i))
    expect(pieces[0][0].y).toBeCloseTo(h / 2, 2)
    expect(pieces[0][pieces[0].length - 1].y).toBeCloseTo(h, 2)
    for (let i = 1; i < k; i++) {
      expect(pieces[i][0].y).toBeCloseTo(0, 2)
      expect(pieces[i][pieces[i].length - 1].y).toBeCloseTo(h, 2)
      // the two slices meet at the row edge without a sideways step
      expect(pieces[i][0].x).toBeCloseTo(pieces[i - 1][pieces[i - 1].length - 1].x, 2)
    }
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

describe('curve every turn', () => {
  const h = 40

  it('squeezes a wide hop into its own row without a corner', () => {
    const pts = glideTight(0, 9, h)
    expect(pts[0]).toEqual({ x: laneX(0), y: h / 2 })
    expect(pts[pts.length - 1].x).toBeCloseTo(laneX(9), 2)
    expect(pts[pts.length - 1].y).toBeCloseTo(h, 2)
    // It leaves and arrives along the lane. The samples are 1/16 apart, so the first step covers
    // a little of the sideways travel by construction; what matters is that it is a small part
    // of the whole hop, which a corner would not be.
    const across = Math.abs(laneX(9) - laneX(0))
    expect(Math.abs(pts[1].x - pts[0].x)).toBeLessThan(across * 0.03)
    expect(Math.abs(pts[pts.length - 1].x - pts[pts.length - 2].x)).toBeLessThan(across * 0.03)
    // every point stays inside the row
    for (const p of pts) {
      expect(p.y).toBeGreaterThanOrEqual(h / 2 - 0.01)
      expect(p.y).toBeLessThanOrEqual(h + 0.01)
    }
  })

  it('is flatter than the one-angle bend, which is the trade it makes', () => {
    const tight = glideTight(0, 3, h)
    const bend = glidePoints(0, 3, h)
    const span = (p: Pt[]) => p[p.length - 1].y - p[0].y
    expect(span(tight)).toBeLessThan(span(bend))
  })
})
