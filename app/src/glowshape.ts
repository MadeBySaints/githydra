/** Neon glow geometry: pure, so the shapes can be tested without a browser. */
import { laneX, turn } from './graphshape'

export type Pt = { x: number; y: number }

const round = (n: number) => Math.round(n * 100) / 100

/** Sample a quadratic curve, excluding its start point. */
function quad(p0: Pt, c: Pt, p1: Pt, steps: number): Pt[] {
  const out: Pt[] = []
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, u = 1 - t
    out.push({
      x: round(u * u * p0.x + 2 * u * t * c.x + t * t * p1.x),
      y: round(u * u * p0.y + 2 * u * t * c.y + t * t * p1.y),
    })
  }
  return out
}

/** The quarter turn where a lane bends into a node. */
const BEND_STEPS = 6

/** From this node sideways to lane `to`, then down into the next row. */
export function branchPoints(from: number, to: number, h: number): Pt[] {
  const a = laneX(from), b = laneX(to), mid = h / 2, r = turn(b - a, mid), s = Math.sign(b - a)
  const start = { x: a, y: mid }
  const corner = { x: b - s * r, y: mid }
  const end = { x: b, y: mid + r }
  return [start, corner, ...quad(corner, { x: b, y: mid }, end, BEND_STEPS), { x: b, y: h }]
}

/** From lane `from` in the row above, down and sideways into this node. */
export function joinPoints(from: number, to: number, h: number): Pt[] {
  const a = laneX(from), b = laneX(to), mid = h / 2, r = turn(b - a, mid), s = Math.sign(b - a)
  const start = { x: a, y: 0 }
  const corner = { x: a, y: mid - r }
  const end = { x: a + s * r, y: mid }
  return [start, corner, ...quad(corner, { x: a, y: mid }, end, BEND_STEPS), { x: b, y: mid }]
}

export type RibbonOpts = {
  /** Half-width of the full-strength part, in px. */
  halfW: number
  /** Width factor (0..1) the glow narrows to at a tapered end. */
  minW?: number
  /** Distance over which it grows back to full width, in px. */
  ramp?: number
  /** Narrow towards the first point: used where the lane bends into a node. */
  taperStart?: boolean
  /** Narrow towards the last point: used where a lane arrives at this node. */
  taperEnd?: boolean
}

/**
 * Outline of a glow ribbon along a polyline: a closed path to fill rather than a stroke.
 * A stroke has a single width for the whole path, but the glow has to narrow where the lane
 * bends into a node and stay full width on the straight runs; that difference is what turns a
 * string of bright beads into a neon tube.
 *
 * One row's ribbon stops exactly on the row edge. Two neighbouring rows therefore abut rather
 * than overlap, and after the blur their tails add up to one even band; overlapping them by a
 * few px instead painted the joint twice as bright, which read as a stripe at every row.
 */
export function ribbon(pts: Pt[], o: RibbonOpts): string {
  const n = pts.length
  if (n < 2) return ''
  const minW = o.minW ?? 0.26, ramp = o.ramp ?? 13
  const p = pts
  const cum: number[] = [0]
  for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y))
  const total = cum[cum.length - 1]
  const wf = (d: number) => minW + (1 - minW) * Math.min(1, Math.max(0, d / ramp))
  const left: string[] = [], right: string[] = []
  for (let i = 0; i < p.length; i++) {
    const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)]
    let nx = -(b.y - a.y), ny = b.x - a.x
    const m = Math.hypot(nx, ny) || 1
    nx /= m; ny /= m
    let f = 1
    if (o.taperStart) f = Math.min(f, wf(cum[i]))
    if (o.taperEnd) f = Math.min(f, wf(total - cum[i]))
    const hw = o.halfW * f
    left.push(`${round(p[i].x + nx * hw)} ${round(p[i].y + ny * hw)}`)
    right.push(`${round(p[i].x - nx * hw)} ${round(p[i].y - ny * hw)}`)
  }
  return `M${right.join('L')}L${left.reverse().join('L')}Z`
}
