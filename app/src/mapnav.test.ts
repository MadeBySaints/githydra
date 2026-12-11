import { describe, expect, it } from 'vitest'
import {
  easeView, fitRows, fitView, glide, panBy, panSpeed, speedAtRest, toWorld, viewAtRest, visible, wheelScale, zoomAt,
  MAX_SCALE, MIN_SCALE, type View,
} from './mapnav'

const v = (scale: number, x = 0, y = 0): View => ({ scale, x, y })

describe('zoom', () => {
  it('keeps the point under the cursor exactly where it is', () => {
    const before = v(1.4, 120, -40)
    const world = toWorld(before, 320, 210)
    const after = zoomAt(before, 320, 210, 2.6)
    const still = toWorld(after, 320, 210)
    expect(still.x).toBeCloseTo(world.x, 6)
    expect(still.y).toBeCloseTo(world.y, 6)
  })

  it('clamps the range', () => {
    expect(zoomAt(v(1), 0, 0, 1e9).scale).toBe(MAX_SCALE)
    expect(zoomAt(v(1), 0, 0, 1e-9).scale).toBe(MIN_SCALE)
  })

  it('normalises wheel delta modes, so a trackpad and a wheel agree', () => {
    // One notch of a line-mode wheel is 3 lines; the same gesture in pixels is 48px.
    expect(wheelScale(3, 1)).toBeCloseTo(wheelScale(48, 0), 6)
    // A page-mode event is bigger again, and a huge flick is capped instead of jumping.
    expect(wheelScale(1, 2)).toBeCloseTo(wheelScale(400, 0), 6)
    expect(wheelScale(4000, 0)).toBe(wheelScale(1e6, 0))
    expect(wheelScale(-4000, 0)).toBe(wheelScale(4000, 0) ** -1)
  })

  it('zooms in on a negative delta and out on a positive one', () => {
    expect(wheelScale(-100)).toBeGreaterThan(1)
    expect(wheelScale(100)).toBeLessThan(1)
  })
})

describe('easing', () => {
  it('moves toward the target without overshooting, and lands', () => {
    const target = v(2, 400, -120)
    let cur = v(1, 0, 0)
    for (let i = 0; i < 120; i++) cur = easeView(cur, target, 16.7)
    expect(cur.scale).toBeCloseTo(target.scale, 2)
    expect(cur.x).toBeCloseTo(target.x, 2)
    expect(viewAtRest(cur, target)).toBe(true)
  })

  it('takes a short, smooth transition rather than one jump', () => {
    const target = v(1.5, 0, 0)
    const one = easeView(v(1, 0, 0), target, 16.7)
    expect(one.scale).toBeGreaterThan(1)
    expect(one.scale).toBeLessThan(1.2)
  })

  it('is frame-rate independent: two half frames land where one full frame does', () => {
    const target = v(2, 100, 100)
    const one = easeView(v(1, 0, 0), target, 16.7)
    const half = easeView(easeView(v(1, 0, 0), target, 8.35), target, 8.35)
    expect(half.scale).toBeCloseTo(one.scale, 6)
    expect(half.x).toBeCloseTo(one.x, 6)
  })
})

describe('pan', () => {
  it('moves 1:1 with the pointer', () => {
    expect(panBy(v(2, 10, 20), 30, -12)).toEqual({ scale: 2, x: 40, y: 8 })
  })

  it('keeps a throw as a speed that friction eventually stops', () => {
    const speed = panSpeed({ x: 0, y: 0, t: 0 }, 60, -30, 20)
    expect(speed.x).toBeCloseTo(3, 6)
    expect(speedAtRest(speed)).toBe(false)
    let cur = v(1, 0, 0)
    let s = { x: speed.x, y: speed.y }
    let frames = 0
    while (!speedAtRest(s) && frames < 600) {
      const next = glide(cur, s, 16.7)
      cur = next.view
      s = next.speed
      frames++
    }
    expect(frames).toBeLessThan(120)
    expect(speedAtRest(s)).toBe(true)
    // It glided forward, not backward.
    expect(cur.x).toBeGreaterThan(0)
  })

  it('a still pointer is no speed at all', () => {
    expect(speedAtRest(panSpeed({ x: 5, y: 5, t: 0 }, 5, 5, 16))).toBe(true)
  })
})

describe('fit', () => {
  const extent = { minX: -200, maxX: 200, minY: 0, maxY: 8000 }

  it('fits everything when asked, and centres it', () => {
    const view = fitView(extent, 1000, 600)
    expect(view.scale).toBeCloseTo((600 - 96) / 8000, 5)
    const midX = ((extent.minX + extent.maxX) / 2) * view.scale + view.x
    expect(midX).toBeCloseTo(500, 4)
    const midY = ((extent.minY + extent.maxY) / 2) * view.scale + view.y
    expect(midY).toBeCloseTo(300, 4)
  })

  it('opens on the newest rows rather than the width of a narrow map', () => {
    // A five-lane history is ~220px wide and 8,000px tall. Fitting the width would zoom to 4x and
    // show four commits; the opening view must be decided by how many rows read well.
    const tall = { minX: 0, maxX: 220, minY: 0, maxY: 8000 }
    const view = fitRows(tall, 1000, 700, 24)
    expect(view.scale).toBeLessThan(1)
    expect(view.scale).toBeGreaterThan(0.5)
    // The newest row sits just above the bottom edge and the whole extent is out of view above.
    const bottom = tall.maxY * view.scale + view.y
    expect(bottom).toBeGreaterThan(600)
    expect(bottom).toBeLessThan(700)
    // Horizontally centred.
    expect(((tall.minX + tall.maxX) / 2) * view.scale + view.x).toBeCloseTo(500, 4)
  })
})

describe('culling', () => {
  it('knows what is on screen', () => {
    const view = v(1, 0, 0)
    expect(visible(view, 800, 600, 100, 100)).toBe(true)
    expect(visible(view, 800, 600, -100, 100)).toBe(false)
    expect(visible(view, 800, 600, 900, 100)).toBe(false)
  })
})
