/**
 * The Map view: history as a force-directed map rather than a list.
 *
 * Nodes are commits, links are parent edges. Springs pull a commit toward its parents, charge
 * pushes unrelated commits apart, and a weak pull keeps time running north to south so the map
 * is still readable as history rather than a pile. Everything here is pure and deterministic:
 * the same rows and limit always give the same picture, which is what makes it testable and
 * stops the map from drifting every time you switch tabs.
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
}
export type MapEdge = { a: string; b: string }
export type MapLayout = { nodes: MapNode[]; edges: MapEdge[]; total: number }

/** How many commits a map may draw. Each one is a circle and a per-frame simulation step. */
export const MAP_LIMIT_DEFAULT = 300
export const MAP_LIMITS = [150, 300, 600, 1000] as const

/**
 * A cheap deterministic number in [0, 1) from a string. Used to break the perfect symmetry of
 * the initial ring, which would otherwise make the simulation collapse along an axis.
 */
export function hash01(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  // mix the sign away, then take the low bits as a fraction
  return ((h >>> 0) % 100003) / 100003
}

/**
 * Take the newest `limit` commits and the parent edges that stay inside that window. A parent
 * outside the loaded page has no node to land on; drawing it would invent a dangling line.
 */
export function buildMap(rows: CommitRow[], limit = MAP_LIMIT_DEFAULT): MapLayout {
  const n = Math.max(0, Math.min(rows.length, Math.round(limit) || MAP_LIMIT_DEFAULT))
  const used = rows.slice(0, n)
  const seen = new Set(used.map(r => r.id))
  const nodes: MapNode[] = used.map(r => ({
    id: r.id, x: 0, y: 0, lane: r.lane, time: r.time, author: r.author, summary: r.summary,
  }))
  const edges: MapEdge[] = []
  for (const r of used) {
    for (const p of r.parents ?? []) if (seen.has(p)) edges.push({ a: r.id, b: p })
  }
  return { nodes, edges, total: rows.length }
}

export type LayoutOpts = { iters?: number; width?: number; height?: number }

/**
 * Place the nodes. Fruchterman-Reingold with a vertical bias: repulsion and springs decide the
 * shape, and a weak pull toward the commit's chronological row keeps older work above newer.
 */
export function simulate(layout: MapLayout, opts: LayoutOpts = {}): MapLayout {
  const n = layout.nodes.length
  if (n === 0) return layout
  const W = opts.width ?? 1600, H = opts.height ?? 1000
  const iters = Math.max(1, Math.round(opts.iters ?? 280))

  const nodes = layout.nodes.map(nd => {
    const jx = hash01(nd.id + ':x'), jy = hash01(nd.id + ':y')
    return { ...nd, x: W / 2 + (jx - 0.5) * W * 0.7, y: H / 2 + (jy - 0.5) * H * 0.6 }
  })
  const pos = nodes.map(nd => ({ x: nd.x, y: nd.y }))
  const vel = nodes.map(() => ({ x: 0, y: 0 }))

  // Chronological target: north is older, so time runs downward. The map is a history, so up is
  // earlier and the newest work sits at the bottom.
  let tmin = Infinity, tmax = -Infinity
  for (const nd of nodes) { if (nd.time < tmin) tmin = nd.time; if (nd.time > tmax) tmax = nd.time }
  const targetY = (t: number) => (tmax === tmin ? H / 2 : H * 0.1 + ((t - tmin) / (tmax - tmin)) * H * 0.8)

  const at = new Map(nodes.map((nd, i) => [nd.id, i]))
  const edges = layout.edges
    .map(e => ({ a: at.get(e.a)!, b: at.get(e.b)! }))
    .filter(e => e.a !== undefined && e.b !== undefined && e.a !== e.b)

  const k = Math.sqrt((W * H) / Math.max(1, n))
  // Repulsion only reaches a few k. Beyond that a pair is "far" and can be ignored: that bounds
  // the cloud, so the map settles into a shape instead of expanding until gravity gives out.
  const cutoff = k * 3
  const cutoff2 = cutoff * cutoff
  let temp = W / 10

  for (let step = 0; step < iters; step++) {
    const dxs = new Float64Array(n)
    const dys = new Float64Array(n)

    // Charge: nearby pairs push apart, fading to nothing at the cutoff.
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let dx = pos[i].x - pos[j].x, dy = pos[i].y - pos[j].y
        let d2 = dx * dx + dy * dy
        if (d2 > cutoff2) continue
        if (d2 < 1e-4) {
          // Perfectly coincident nodes: nudge deterministically so they never divide by zero.
          dx = hash01(nodes[i].id + '#') - 0.5
          dy = hash01(nodes[j].id + '#') - 0.5
          d2 = dx * dx + dy * dy + 0.01
        }
        const d = Math.sqrt(d2)
        const f = ((k * k) / d) * (1 - d / cutoff)
        const ux = dx / d, uy = dy / d
        dxs[i] += ux * f; dys[i] += uy * f
        dxs[j] -= ux * f; dys[j] -= uy * f
      }
    }

    // Springs: a child and its parent want to sit a comfortable edge apart.
    for (const e of edges) {
      const dx = pos[e.a].x - pos[e.b].x, dy = pos[e.a].y - pos[e.b].y
      const d = Math.hypot(dx, dy) || 0.01
      const f = ((d * d) / k) * 0.5
      const ux = dx / d, uy = dy / d
      dxs[e.a] -= ux * f; dys[e.a] -= uy * f
      dxs[e.b] += ux * f; dys[e.b] += uy * f
    }

    // A weak pull toward this commit's place in time, and a loose gravity toward the middle so
    // the map settles into a cloud instead of piling against the edges of the canvas.
    for (let i = 0; i < n; i++) {
      dys[i] += (targetY(nodes[i].time) - pos[i].y) * 0.03
      dxs[i] += (W / 2 - pos[i].x) * 0.01
      dys[i] += (H / 2 - pos[i].y) * 0.004
    }

    // Cool down: move at most `temp`, keeping a little momentum so the layout settles smoothly.
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(dxs[i], dys[i]) || 0.01
      const lim = Math.min(d, temp)
      vel[i].x = (vel[i].x + (dxs[i] / d) * lim) * 0.55
      vel[i].y = (vel[i].y + (dys[i] / d) * lim) * 0.55
      pos[i].x += vel[i].x
      pos[i].y += vel[i].y
    }
    temp = Math.max(0.35, temp * 0.96)
  }

  // Normalise into the requested box, keeping the shape: the renderer fits to the pane anyway,
  // but a bounded result keeps the maths honest and the tests meaningful.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const p of pos) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y
  }
  const bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY)
  const fit = Math.min(W / bw, H / bh) * 0.94
  const ox = W / 2 - ((minX + maxX) / 2) * fit
  const oy = H / 2 - ((minY + maxY) / 2) * fit
  for (let i = 0; i < n; i++) {
    pos[i].x = pos[i].x * fit + ox
    pos[i].y = pos[i].y * fit + oy
  }

  return {
    total: layout.total,
    edges: layout.edges,
    nodes: layout.nodes.map((nd, i) => ({ ...nd, x: pos[i].x, y: pos[i].y })),
  }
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
