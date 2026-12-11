/**
 * View maths for the Map canvas: pure, so the zoom and pan feel can be tested without a browser.
 *
 * A canvas has one transform, `screen = world * scale + offset`. Everything here works on that
 * pair so the view can be eased toward a target and drawn from a single source of truth.
 */

export type View = { scale: number; x: number; y: number }
export type Extent = { minX: number; maxX: number; minY: number; maxY: number }

export const MIN_SCALE = 0.05
export const MAX_SCALE = 8

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

export const toWorld = (v: View, sx: number, sy: number) => ({
  x: (sx - v.x) / v.scale,
  y: (sy - v.y) / v.scale,
})

/** Zoom to `scale` while keeping the world point under (sx, sy) exactly where it is. */
export function zoomAt(v: View, sx: number, sy: number, scale: number): View {
  const next = clamp(scale, MIN_SCALE, MAX_SCALE)
  const k = next / v.scale
  return { scale: next, x: sx - (sx - v.x) * k, y: sy - (sy - v.y) * k }
}

/**
 * Turn a wheel event into a scale multiplier.
 *
 * `deltaMode` is not optional in practice: a mouse wheel reports lines (mode 1) on some systems
 * and a trackpad reports pixels (mode 0), so the same gesture would zoom ten times as far. The
 * per-event delta is also capped, so a flick that reports 400px does not jump four notches at
 * once; the easing is what makes it feel smooth.
 */
export function wheelScale(deltaY: number, deltaMode = 0, speed = 0.0016): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY
  const capped = clamp(px, -140, 140)
  return Math.exp(-capped * speed)
}

/**
 * Ease the current view toward a wanted one. `rate` is per 16.7ms frame, so the feel does not
 * depend on the display's refresh rate.
 */
export function easeView(cur: View, target: View, dt: number, rate = 0.22): View {
  const frames = clamp(dt / 16.7, 0.2, 4)
  const f = 1 - Math.pow(1 - rate, frames)
  return {
    scale: cur.scale + (target.scale - cur.scale) * f,
    x: cur.x + (target.x - cur.x) * f,
    y: cur.y + (target.y - cur.y) * f,
  }
}

/** Close enough that easing can stop and the loop can idle. */
export const viewAtRest = (cur: View, target: View) =>
  Math.abs(cur.scale - target.scale) < 0.0004 &&
  Math.abs(cur.x - target.x) < 0.05 &&
  Math.abs(cur.y - target.y) < 0.05

/**
 * Move the view by a drag delta and leave the pan speed behind, so letting go keeps a short
 * glide instead of stopping dead. The speed is in screen px per ms.
 */
export function panBy(v: View, dx: number, dy: number): View {
  return { ...v, x: v.x + dx, y: v.y + dy }
}

export function panSpeed(prev: { x: number; y: number; t: number } | null, x: number, y: number, t: number) {
  if (!prev) return { x: 0, y: 0, t }
  const ms = Math.max(1, t - prev.t)
  return { x: (x - prev.x) / ms, y: (y - prev.y) / ms, t }
}

/** Carry the pan on for one frame, losing speed to friction. */
export function glide(v: View, speed: { x: number; y: number }, dt: number, friction = 0.9) {
  const frames = clamp(dt / 16.7, 0.2, 4)
  const f = Math.pow(friction, frames)
  return {
    view: { ...v, x: v.x + speed.x * dt * 0.55, y: v.y + speed.y * dt * 0.55 },
    speed: { x: speed.x * f, y: speed.y * f },
  }
}

/** Pan speed slow enough to stop. */
export const speedAtRest = (s: { x: number; y: number }) => Math.hypot(s.x, s.y) < 0.02

/** Frame the whole map, centred, with `pad` screen px of margin. */
export function fitView(e: Extent, w: number, h: number, opts: { pad?: number } = {}): View {
  const pad = opts.pad ?? 48
  const bw = Math.max(1, e.maxX - e.minX)
  const bh = Math.max(1, e.maxY - e.minY)
  const scale = clamp(Math.min((w - pad * 2) / bw, (h - pad * 2) / bh), MIN_SCALE, MAX_SCALE)
  return {
    scale,
    x: w / 2 - ((e.minX + e.maxX) / 2) * scale,
    y: h / 2 - ((e.minY + e.maxY) / 2) * scale,
  }
}

/**
 * The view a map opens on: the newest `rows` commits, centred, with the newest row just above the
 * bottom edge. Fitting the *width* of a tall narrow map is meaningless (a five-lane history is
 * only a couple of hundred px wide, so width-only fit would zoom in until four commits filled the
 * screen); the number of rows the reader wants to see is the useful unit.
 */
export function fitRows(e: Extent, w: number, h: number, rowPx: number, rows = 34, pad = 44): View {
  const scale = clamp((h - pad * 2) / Math.max(1, rows * rowPx), MIN_SCALE, 1.4)
  const cx = (e.minX + e.maxX) / 2
  return { scale, x: w / 2 - cx * scale, y: h - pad - e.maxY * scale }
}

/** Would a point be visible at this view? Used to skip drawing what is off screen. */
export const visible = (v: View, w: number, h: number, x: number, y: number, margin = 24) => {
  const sx = x * v.scale + v.x, sy = y * v.scale + v.y
  return sx >= -margin && sy >= -margin && sx <= w + margin && sy <= h + margin
}
