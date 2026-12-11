/**
 * The Map view: history as a map you move around rather than a list you scroll.
 *
 * A git history is almost a path, so a layout that lets force decide everything has to fold that
 * path many times to fit one screen (300 commits needed about 21,000px of link across a 1,900px
 * pane, i.e. 38 folds). Instead time is the spine: every commit gets its own row, newest at the
 * bottom, and the lane the Lanes view already gave it is its column. A linear history is then a
 * single clean line, and a branch is a strand that leaves the spine and comes back.
 *
 * The physics is incremental and small: a node's home is its cell, and a step eases it there. The
 * view runs one step per frame, so a disturbed map settles in front of you and nothing blocks a
 * frame. Nothing is random, so the same history always gives the same picture.
 */
import type { CommitRow } from './api'

export type MapNode = {
  id: string
  x: number
  y: number
  /** lane in the Lanes view, reused as the colour index */
  lane: number
  time: number
  author: string
  summary: string
  /** index in the drawn window, 0 is the newest commit */
  row: number
}
export type MapEdge = { a: string; b: string }
export type MapLayout = {
  nodes: MapNode[]
  edges: MapEdge[]
  total: number
  /** Commits the user has placed by hand: they stay where they were dropped. */
  pinned?: Set<string>
}

/** Speed the layout cools at once nothing is touching it. */
export type MapVel = { vx: Float64Array; vy: Float64Array }

/** How many commits a map may draw. Each one is a circle and a per-frame simulation step. */
export const MAP_LIMIT_DEFAULT = 300
export const MAP_LIMITS = [150, 300, 600, 1000] as const

/** Height of one commit's row on the spine, in world px. */
export const MAP_SPINE = 24
/** Width of one lane column, in world px. */
export const MAP_COL = 44
/** How far a node may be dragged from its row before the clamp stops it. */
export const MAP_SPINE_MAX = 120
/** Alpha below which the layout is considered at rest. */
export const MAP_ALPHA_MIN = 0.02

/**
 * A cheap deterministic number in [0, 1) from a string. Kept for the seeded helpers and the
 * tests; the layout itself is a grid and needs no randomness at all.
 */
export function hash01(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return ((h >>> 0) % 100003) / 100003
}

/** Where a commit's lane sits. The lane the history already uses is the column it gets. */
export const laneX = (lane: number) => lane * MAP_COL

/**
 * Take the newest `limit` commits and the parent edges that stay inside that window. A parent
 * outside the loaded page has no node to land on; drawing it would invent a dangling line.
 */
export function buildMap(rows: CommitRow[], limit = MAP_LIMIT_DEFAULT): MapLayout {
  const n = Math.max(0, Math.min(rows.length, Math.round(limit) || MAP_LIMIT_DEFAULT))
  const used = rows.slice(0, n)
  const seen = new Set(used.map(r => r.id))
  const nodes: MapNode[] = used.map((r, i) => ({
    id: r.id,
    // The lane is already the answer to "which side of the spine is this commit on", so the map
    // uses it as the column and keeps time as the row. Nothing is random, so the same history
    // always gives the same picture and a straight history is a straight line.
    x: laneX(r.lane),
    y: spineY(i, n),
    lane: r.lane,
    time: r.time,
    author: r.author,
    summary: r.summary,
    row: i,
  }))
  const edges: MapEdge[] = []
  for (const r of used) {
    for (const p of r.parents ?? []) if (seen.has(p)) edges.push({ a: r.id, b: p })
  }
  return { nodes, edges, total: rows.length }
}

/** Where row `i` sits, with row 0 (the newest commit) lowest, so history runs upward. */
export const spineY = (i: number, n: number) => (n - 1 - i) * MAP_SPINE

/** Fresh velocities, all at rest. */
export function makeVel(n: number): MapVel {
  return { vx: new Float64Array(n), vy: new Float64Array(n) }
}

/** Where a node belongs: its own row on the spine, its own lane column. */
export const homeX = (nd: MapNode) => laneX(nd.lane)
export const homeY = (nd: MapNode, n: number) => spineY(nd.row, n)

/**
 * One step of the layout. `alpha` is the remaining heat (0..1): it softens the spring, so a
 * layout that has just been disturbed eases home over a few dozen frames instead of snapping.
 *
 * The layout is a grid, not a simulation of competing forces, and that is the fix for the
 * failure the first attempt had: with edges allowed to move nodes, a single long merge edge
 * dragged its commits thirty rows off the spine (a 926px link, 54 stray columns, nodes 6px
 * apart) and the map folded into a thread. Here a node's home is its own cell, and the only
 * thing that ever moves it is the user's hand.
 */
export function stepMap(layout: MapLayout, vel: MapVel, alpha: number): void {
  const { nodes } = layout
  const n = nodes.length
  if (!n) return
  const pinned = layout.pinned
  // Underdamped on purpose: the pair settles in about 25 frames and arrives without a bounce.
  const k = 0.16 * (0.4 + 0.6 * alpha)
  const damp = 0.82

  for (let i = 0; i < n; i++) {
    const nd = nodes[i]
    if (pinned?.has(nd.id)) { vel.vx[i] = 0; vel.vy[i] = 0; continue }
    const hx = homeX(nd), hy = homeY(nd, n)
    vel.vx[i] = (vel.vx[i] + (hx - nd.x) * k) * damp
    vel.vy[i] = (vel.vy[i] + (hy - nd.y) * k) * damp
    nd.x += vel.vx[i]
    nd.y += vel.vy[i]
    // Close enough snaps: the cooler a layout gets, the smaller the step, and a fractional
    // pixel of drift is worth less than the certainty of an exact grid.
    if (Math.abs(hx - nd.x) < 0.35 && Math.abs(vel.vx[i]) < 0.35) { nd.x = hx; vel.vx[i] = 0 }
    if (Math.abs(hy - nd.y) < 0.35 && Math.abs(vel.vy[i]) < 0.35) { nd.y = hy; vel.vy[i] = 0 }
  }
}

/** Heat a layout back up, e.g. after a node is dragged. */
export const reheat = (heat: { alpha: number }, amount = 0.5) => {
  heat.alpha = Math.min(1, Math.max(heat.alpha, amount))
}

/** Cool down one frame. Returns false once the layout is at rest. */
export const cool = (heat: { alpha: number }) => {
  heat.alpha *= 0.94
  return heat.alpha > MAP_ALPHA_MIN
}

/** Run the layout to rest. Pure in the sense that it returns a new layout, not a new global. */
export function simulate(layout: MapLayout, opts: { steps?: number; width?: number; height?: number } = {}): MapLayout {
  const copy: MapLayout = {
    total: layout.total,
    edges: layout.edges,
    nodes: layout.nodes.map(nd => ({ ...nd })),
  }
  const n = copy.nodes.length
  if (!n) return copy
  const vel = makeVel(n)
  const steps = Math.max(1, Math.round(opts.steps ?? 320))
  const heat = { alpha: 1 }
  for (let i = 0; i < steps; i++) {
    stepMap(copy, vel, heat.alpha)
    if (!cool(heat)) break
  }
  return copy
}

/** Latest, smallest interesting edge length: a short map edge reads as a relationship. */
export const mapExtent = (layout: MapLayout) => {
  if (!layout.nodes.length) return { minX: 0, maxX: 1, minY: 0, maxY: 1 }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const n of layout.nodes) {
    if (n.x < minX) minX = n.x
    if (n.x > maxX) maxX = n.x
    if (n.y < minY) minY = n.y
    if (n.y > maxY) maxY = n.y
  }
  return { minX, maxX, minY, maxY }
}

/** Widest edge in the layout, and the closest pair: what the tests assert on. */
export function mapSpacing(layout: MapLayout): { maxEdge: number; minPair: number } {
  const at = new Map(layout.nodes.map((n, i) => [n.id, i]))
  let maxEdge = 0
  for (const e of layout.edges) {
    const a = at.get(e.a), b = at.get(e.b)
    if (a === undefined || b === undefined) continue
    const p = layout.nodes[a], q = layout.nodes[b]
    maxEdge = Math.max(maxEdge, Math.hypot(p.x - q.x, p.y - q.y))
  }
  let minPair = Infinity
  for (let i = 0; i < layout.nodes.length; i++) {
    for (let j = i + 1; j < layout.nodes.length; j++) {
      const p = layout.nodes[i], q = layout.nodes[j]
      minPair = Math.min(minPair, Math.hypot(p.x - q.x, p.y - q.y))
    }
  }
  return { maxEdge, minPair }
}
