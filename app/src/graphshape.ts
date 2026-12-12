/** Geometry for the commit graph: pure, so it can be tested. */
export const LANE_W = 22, PAD = 16, NODE_R = 11, TURN = 9
const LANE_COLORS = 10
export const laneX = (l: number) => PAD + l * LANE_W
/** Themes define --lane-0 … --lane-9. */
export const laneColor = (l: number) => `var(--lane-${l % LANE_COLORS})`
// The pill connector is a single element in the Branch / Tag cell (.ref-line in index.css),
// coloured by --lead on .commit-row; the graph SVG does not draw any part of it.

export type Pt = { x: number; y: number }
const r2 = (n: number) => Math.round(n * 100) / 100

const turn = (dx: number, mid: number) => Math.min(TURN, Math.abs(dx), mid)
export { turn }

/** From this node sideways to lane `to`, then down into the next row. */
export function branchPath(from: number, to: number, h: number): string {
  const x = laneX(from), t = laneX(to), mid = h / 2, r = turn(t - x, mid), s = Math.sign(t - x)
  return `M${x} ${mid}H${t - s * r}Q${t} ${mid} ${t} ${mid + r}V${h}`
}

/** From lane `from` in the row above, down and sideways into this node. */
export function joinPath(from: number, to: number, h: number): string {
  const f = laneX(from), x = laneX(to), mid = h / 2, r = turn(x - f, mid), s = Math.sign(x - f)
  return `M${f} 0V${mid - r}Q${f} ${mid} ${f + s * r} ${mid}H${x}`
}

/**
 * A vertical-tangent S between two points: it leaves `a` the way a lane runs and arrives at `b`
 * the same way, so the light flows through the bend instead of stopping at an elbow.
 */
function sCurve(a: Pt, b: Pt, steps: number): Pt[] {
  const dy = b.y - a.y, c = dy * 0.45
  const out: Pt[] = []
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, u = 1 - t
    // x eases between the lanes; y is pulled towards a straight drop at both ends
    const x = u * u * u * a.x + 3 * u * u * t * a.x + 3 * u * t * t * b.x + t * t * t * b.x
    const y = u * u * u * a.y + 3 * u * u * t * (a.y + c) + 3 * u * t * t * (b.y - c) + t * t * t * b.y
    out.push({ x: r2(x), y: r2(y) })
  }
  return out
}

/**
 * The one angle every lane change takes: one lane sideways for half a row down.
 *
 * It is the angle a one-lane hop has always had, and making it the only angle is what keeps a
 * two-lane hop from being flatter than a one-lane one, and a six-lane hop from going flat.
 */
export const LANES_PER_ROW = 2

/** Rows a lane change of `d` lanes needs at that angle. One lane still fits its own row. */
export const glideRows = (d: number) => 1 + Math.floor(Math.abs(d) / LANES_PER_ROW)

/**
 * A branch that leaves this node and glides down into lane `to`, arriving `k` rows lower.
 *
 * Both ends are vertical: it leaves the node the way a lane does, and it meets the lane below
 * head-on instead of at a corner. That is what lets the glow run through the bend as one
 * continuous light rather than stopping at an elbow.
 *
 * The sideways travel always costs the same amount of height, so the bend has one angle no
 * matter how wide the hop is. A wide hop therefore takes whole rows: it lands on the row edge
 * below the bend, and where an even hop still has half a row left it runs straight down in the
 * new lane. That is what makes a nine-lane merge a long, calm diagonal instead of a flat
 * squiggle across the row.
 */
export function glidePoints(from: number, to: number, h: number, k = glideRows(to - from)): Pt[] {
  const rows = Math.max(glideRows(to - from), Math.max(1, k))
  const a = { x: laneX(from), y: h / 2 }
  const lanes = Math.abs(laneX(to) - laneX(from)) / LANE_W
  const b = { x: laneX(to), y: a.y + (lanes / LANES_PER_ROW) * h }
  const pts = sCurve(a, b, Math.max(12, 12 * rows))
  const end = h * rows
  // An even hop finishes the bend mid-row; the rest is the lane itself, going straight down.
  if (end > b.y + 0.05) pts.push({ x: b.x, y: r2(end) })
  return pts
}

/** The same glide, the other way round: from lane `from` in the row above into this node. */
export function joinGlidePoints(from: number, to: number, h: number): Pt[] {
  return sCurve({ x: laneX(from), y: 0 }, { x: laneX(to), y: h / 2 }, 12)
}

/**
 * The same bend squeezed into the one row it starts in, for the "curve every turn" setting.
 *
 * There is no row to borrow, so a wide hop has to cross its lanes in half a row and the curve
 * comes out flat: it still leaves and arrives vertically, so there is no corner anywhere, but it
 * is a long sweep rather than the one angle every other turn keeps. That is the trade the setting
 * exists to show.
 */
export function glideTight(from: number, to: number, h: number): Pt[] {
  return sCurve({ x: laneX(from), y: h / 2 }, { x: laneX(to), y: h }, 16)
}

/**
 * The part of a `k`-row glide that falls inside row `off` (0 is the row it starts in), in that
 * row's own coordinates. Each row draws only its slice, so a wide branch never has to overflow
 * its cell: every row still stops exactly on its own edge, which is what keeps the glow bands
 * abutting instead of painting over each other.
 */
export function glideSlice(from: number, to: number, h: number, k: number, off: number): Pt[] {
  const all = glidePoints(from, to, h, k)
  const lo = off * h, hi = lo + h
  // The curve is sampled, so a row edge falls between two samples. Cut it exactly on the edge:
  // two neighbouring rows have to meet on the same point or the line breaks at every seam.
  const at = (a: Pt, b: Pt, y: number): Pt => {
    const t = b.y === a.y ? 0 : (y - a.y) / (b.y - a.y)
    return { x: r2(a.x + (b.x - a.x) * t), y }
  }
  const out: Pt[] = []
  for (let i = 0; i < all.length; i++) {
    const p = all[i], q = all[i - 1]
    if (!out.length && q && q.y < lo && p.y >= lo) out.push(at(q, p, lo))
    if (p.y >= lo && p.y <= hi) out.push(p)
    else if (out.length && p.y > hi) { out.push(at(q, p, hi)); break }
  }
  const local = out.map(p => ({ x: p.x, y: r2(p.y - lo) }))
  return local.length >= 2 ? local : []
}

/** The same shape as a path string, so a line can sit exactly under its glow. */
export const polyline = (pts: Pt[]) => 'M' + pts.map(p => `${p.x} ${p.y}`).join('L')
