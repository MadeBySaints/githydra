/**
 * The Map view: history as a living constellation rather than a second timeline.
 *
 * The Lanes view already answers "where is this commit in history". A Map that repeated its
 * columns would just be Lanes with panning, so the Map answers a different question: what belongs
 * to what. Every branch (and a few tags) is a big labelled hub pinned on a ring; the commits it
 * owns form a lobe around it, joined by the same parent links the history has. Shared mainline
 * history belongs to HEAD, and a branch's lobe is the part of its history that is still its own.
 * A merge is a visible bridge between two lobes.
 *
 * The layout is a real force simulation, but a small deterministic one: seeded positions, a
 * grid-based short-range repulsion (so 1,000 commits stay roughly linear in time), collision
 * separation, link springs with a capped per-tick displacement, and an orbital tether that keeps a
 * lobe from wandering off. The cap matters: a single long merge edge can pull its two ends
 * together by a few px per tick, but it can never yank 300 nodes across the map the way the naive
 * solver in the first attempt did.
 *
 * It settles once, synchronously, when the view opens; afterwards the view only re-heats it while
 * a node is being dragged. Nothing is random, so the same history always gives the same picture.
 */
import type { CommitRow } from './api'

export type MapKind = 'commit' | 'branch' | 'tag' | 'author'

/**
 * Which question the map answers. `ref` asks what belongs to which branch, which needs ownership
 * rules because history is shared. `author` asks who wrote what, and needs none: a commit has
 * exactly one author, so the lobes are disjoint by construction.
 */
export type MapGroup = 'ref' | 'author'

export type MapNode = {
  id: string
  kind: MapKind
  x: number
  y: number
  /** lane in the Lanes view, reused as the colour index */
  lane: number
  time: number
  author: string
  summary: string
  short: string
  /** index in the drawn window, 0 is the newest commit */
  row: number
  /** drawn radius in world px */
  r: number
  /** hub's direction on the ring, in radians; used to put its label outside the lobe */
  angle?: number
  /** ref name, for a hub */
  name?: string
  /** every ref name this node stands for, when several refs point at one commit */
  names?: string[]
  /** commit a hub points at */
  tip?: string
  /** commits in this hub's lobe */
  count?: number
  /** the current branch (or a tag's tip carries HEAD) */
  head?: boolean
  /** a commit with more than one parent */
  merge?: boolean
  /** how many history links touch a commit */
  weight?: number
  /** hub this commit was reached from; a hub owns itself */
  owner?: string
  /** how far this lobe may spread before the tether pulls it back */
  orbit?: number
  /**
   * A marker that annotates the map rather than shaping it: it takes no part in the layout, the
   * fit, or the collision pass, and it is only drawn when the reader is close enough to read it.
   */
  ghost?: boolean
}

export type MapEdge = { a: string; b: string; kind: 'parent' | 'ref' }

export type MapLayout = {
  nodes: MapNode[]
  edges: MapEdge[]
  total: number
  /** which grouping produced the hubs */
  group?: MapGroup
  /** refs found in the drawn window, including any past the marker limit */
  refs?: number
  /** authors found in the drawn window, before the tail is folded together */
  authors?: number
  /** Commits the user has placed by hand: they stay where they were dropped. */
  pinned?: Set<string>
  /** id -> index, built once and reused by every simulation step. */
  at?: Map<string, number>
}

/** Layout heat: one velocity pair per node. */
export type MapVel = { vx: Float64Array; vy: Float64Array }

/** How many commits a map may draw. Each one is a circle and a simulation step. */
export const MAP_LIMIT_DEFAULT = 300
export const MAP_LIMITS = [150, 300, 600, 1000] as const
/** Branches and tags get a marker; this many refs is the point where a map stops being a map. */
export const MAP_REFS_MAX = 80
/** People on the ring. A repo has a handful of regulars; the rest fold into one hub. */
export const MAP_AUTHORS_MAX = 10
/** Alpha below which the layout is considered at rest. */
export const MAP_ALPHA_MIN = 0.02
/** Short-range repulsion radius, in world px. */
export const MAP_REPEL = 34
/** Natural length of a parent link, in world px. */
export const MAP_LINK = 30
/** Bucket size for the repulsion grid. Must be at least MAP_REPEL. */
const MAP_CELL = 64

/** A cheap deterministic number in [0, 1) from a string. */
export function hash01(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return ((h >>> 0) % 100003) / 100003
}

const commitRadius = (weight: number, merge: boolean) => 2.6 + Math.min(2.6, weight * 0.55) + (merge ? 0.8 : 0)
const hubRadius = (count: number) => 9 + Math.min(9, Math.sqrt(Math.max(0, count)) * 1.15)
/** How far a lobe of `count` commits spreads, in world px. */
const lobeRadius = (count: number) => 26 + 10 * Math.sqrt(Math.max(1, count))

/**
 * The smallest ring that keeps every lobe clear of its neighbours. Two adjacent hubs `n` apart on
 * a circle of radius R sit `2R·sin(π/n)` apart, so the widest neighbouring pair decides R. The
 * floor stops a two-hub map from folding onto itself.
 */
function ringRadius(radii: number[], pad = 46): number {
  const n = radii.length
  if (n <= 1) return 0
  let need = 0
  for (let i = 0; i < n; i++) need = Math.max(need, radii[i] + radii[(i + 1) % n] + pad)
  return Math.max(190, need / (2 * Math.sin(Math.PI / n)))
}

/**
 * A hub that will become a node: a ref with its tip and ownership count, or a person with the
 * commits they wrote. Keeping one shape lets the rest of the build stay shared.
 */
type HubPlan = {
  id: string
  kind: 'branch' | 'tag' | 'author'
  name: string
  names?: string[]
  tip?: string
  lane: number
  time: number
  head: boolean
  count: number
}

type HubSpec = {
  name: string
  kind: 'branch' | 'tag'
  tip: string
  lane: number
  time: number
  head: boolean
  count: number
}

/** Names that normally carry a repository's shared history, best first. */
const TRUNKS = ['main', 'master', 'trunk', 'develop', 'development']

/**
 * How much a ref deserves the shared mainline. The trunk branch gets it first, then the branch
 * you are on, then any other branch, then tags. Without this rule the checked-out branch would
 * swallow the whole mainline and every other branch would end up an empty satellite, which is
 * exactly the shape that makes a map useless: one lobe and a cloud of labels.
 */
function refRank(h: HubSpec): number {
  if (h.kind === 'tag') return 30
  const tail = h.name.split('/').pop() ?? h.name
  const trunk = TRUNKS.indexOf(tail)
  if (trunk >= 0) return trunk
  return h.head ? 10 : 20
}

/**
 * Branch and tag hubs that a window of history can show. Every local branch is kept; a tag is
 * kept; a remote branch only when no local branch has its name, so `origin/main` does not sit
 * beside `main` saying the same thing.
 */
function hubSpecs(used: CommitRow[]): HubSpec[] {
  const local = new Set<string>()
  for (const r of used) for (const f of r.refs) if (f.kind === 'branch') local.add(f.name)
  const seen = new Map<string, HubSpec>()
  for (const r of used) {
    for (const f of r.refs) {
      if (f.kind === 'remote') {
        const tail = f.name.split('/').slice(1).join('/')
        if (!tail || local.has(tail) || f.name.endsWith('/HEAD')) continue
      }
      if (seen.has(f.name)) continue
      seen.set(f.name, {
        name: f.name,
        kind: f.kind === 'tag' ? 'tag' : 'branch',
        tip: r.id,
        lane: r.lane,
        time: r.time,
        head: f.head,
        count: 0,
      })
    }
  }
  return [...seen.values()].sort((a, b) => refRank(a) - refRank(b) || b.time - a.time)
}

/**
 * Authors as hubs, biggest first. A repo has a handful of regulars and a long tail of one-commit
 * contributors, so the tail folds into one hub that lists everyone in it: still findable by any
 * of their names, but one marker on the ring rather than forty labels. `members` maps an author
 * name to the hub that speaks for them.
 */
function authorPlan(used: CommitRow[]): { plans: HubPlan[]; members: Map<string, string> } {
  const per = new Map<string, number>()
  for (const r of used) {
    const name = r.author?.trim() || 'Unknown'
    per.set(name, (per.get(name) ?? 0) + 1)
  }
  const ranked = [...per].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const fold = ranked.length > MAP_AUTHORS_MAX
  const keep = fold ? ranked.slice(0, MAP_AUTHORS_MAX - 1) : ranked
  const tail = fold ? ranked.slice(MAP_AUTHORS_MAX - 1) : []
  const groups: { name: string; names?: string[]; people: [string, number][] }[] =
    keep.map(([name, count]) => ({ name, people: [[name, count]] }))
  // One leftover is still one person, and calling them "1 other" would be a lie about them.
  if (tail.length === 1) groups.push({ name: tail[0][0], people: [tail[0]] })
  else if (tail.length > 1) {
    groups.push({
      name: `${tail.length} others`,
      names: tail.map(([nm]) => nm),
      people: tail,
    })
  }
  const members = new Map<string, string>()
  const plans = groups.map((g, i) => {
    const id = 'author:' + g.name
    for (const [nm] of g.people) members.set(nm, id)
    return {
      id,
      kind: 'author' as const,
      name: g.name,
      names: g.names,
      lane: i,
      time: 0,
      head: false,
      count: g.people.reduce((s, [, c]) => s + c, 0),
    }
  })
  return { plans, members }
}

/**
 * Take the newest `limit` commits, add the parent links that stay inside that window, and add a
 * hub per ref — or per author, when `group` is `author`. A parent outside the loaded page has no
 * node to land on, so its link is dropped rather than drawn dangling.
 */
export function buildMap(
  rows: CommitRow[],
  limit = MAP_LIMIT_DEFAULT,
  opts: { group?: MapGroup } = {},
): MapLayout {
  const group: MapGroup = opts.group === 'author' ? 'author' : 'ref'
  const n = Math.max(0, Math.min(rows.length, Math.round(limit) || MAP_LIMIT_DEFAULT))
  const used = rows.slice(0, n)
  const byId = new Map(used.map(r => [r.id, r]))
  const nodes: MapNode[] = used.map((r, i) => ({
    id: r.id,
    kind: 'commit',
    x: 0,
    y: 0,
    lane: r.lane,
    time: r.time,
    author: r.author,
    summary: r.summary,
    short: r.short,
    row: i,
    r: 4,
    merge: (r.parents?.length ?? 0) > 1,
  }))
  const at = new Map(nodes.map((nd, i) => [nd.id, i]))
  const edges: MapEdge[] = []
  for (const r of used) {
    for (const p of r.parents ?? []) if (byId.has(p)) edges.push({ a: r.id, b: p, kind: 'parent' })
  }
  const weight = new Map<string, number>()
  for (const e of edges) {
    weight.set(e.a, (weight.get(e.a) ?? 0) + 1)
    weight.set(e.b, (weight.get(e.b) ?? 0) + 1)
  }
  for (const nd of nodes) {
    nd.weight = weight.get(nd.id) ?? 0
    nd.r = commitRadius(nd.weight, !!nd.merge)
  }

  const counts = new Map<string, number>()
  let plans: HubPlan[] = []
  let ring = 0
  /** Authors really present in the window, before the tail is folded. */
  let authorTotal = 0
  /** Refs present in the window, merged markers included. */
  let refTotal = 0

  if (group === 'author') {
    // Nobody shares a commit with anybody, so ownership is a lookup rather than a walk over
    // history. That is what makes this reading calm: the lobes are disjoint by construction,
    // where the ref map has one trunk lobe and a crowd of branches that own nothing.
    const made = authorPlan(used)
    plans = made.plans
    authorTotal = new Set(used.map(r => r.author?.trim() || 'Unknown')).size
    const laneOf = new Map(plans.map(p => [p.id, p.lane]))
    for (const nd of nodes) {
      const id = made.members.get(nd.author?.trim() || 'Unknown')
      if (!id) continue
      nd.owner = id
      // One person, one colour: the lobe reads as a single thing. `lane` is the colour index
      // everywhere in this view, so it is reused rather than adding a second field.
      nd.lane = laneOf.get(id) ?? 0
      counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    // Lobes have real sizes here, so the ring is sized from them instead of from a formula in
    // the number of hubs. Without that a map of two heavy contributors overlaps in the middle.
    ring = ringRadius(plans.map(p => lobeRadius(p.count)))
  } else {
    const specs = hubSpecs(used)
    refTotal = specs.length

    // A commit belongs to the first hub that reaches it. Because the refs are ranked, shared
    // history stays with the trunk (or HEAD) and a branch's lobe is the part of its history that
    // is still its own. The walk stops at commits another hub already owns, so a fully merged
    // branch ends with an empty lobe instead of swallowing the whole history a second time.
    for (const spec of specs) {
      const hubId = 'ref:' + spec.name
      const q = [spec.tip]
      const seen = new Set<string>()
      let count = 0
      for (let qi = 0; qi < q.length; qi++) {
        const id = q[qi]
        if (seen.has(id)) continue
        seen.add(id)
        if (at.has(id) && nodes[at.get(id)!].owner) continue
        const idx = at.get(id)
        if (idx === undefined) continue
        nodes[idx].owner = hubId
        count++
        for (const p of byId.get(id)?.parents ?? []) if (byId.has(p) && !seen.has(p)) q.push(p)
      }
      counts.set(hubId, count)
      spec.count = count
    }

    // A ref that owns nothing is fully merged: its tip is already inside another lobe. Giving it
    // a ring slot would draw an empty orbit with a stem across the whole map, and dropping it
    // would make it unfindable. Instead every such ref becomes a small satellite beside its tip
    // commit, and refs that point at the same commit share one satellite. A group is still found
    // by any of its names and its inspector lists them all.
    //
    // Every ref that owns commits gets a ring slot, because losing one would strand its commits
    // on no hub at all. Only the merged markers are rationed, and only past the point where the
    // map would stop reading as a map.
    plans = specs
      .filter(h => (counts.get('ref:' + h.name) ?? 0) > 0)
      .map(h => ({
        id: 'ref:' + h.name,
        kind: h.kind,
        name: h.name,
        tip: h.tip,
        lane: h.lane,
        time: h.time,
        head: h.head,
        count: counts.get('ref:' + h.name) ?? 0,
      }))
    ring = plans.length <= 1 ? 0 : 150 + 22 * plans.length
  }

  const hubNodes: MapNode[] = plans.map((h, i) => {
    const angle = -Math.PI / 2 + (i * Math.PI * 2) / plans.length
    return {
      id: h.id,
      kind: h.kind,
      name: h.name,
      names: h.names,
      tip: h.tip,
      x: Math.cos(angle) * ring,
      y: Math.sin(angle) * ring,
      angle,
      lane: h.lane,
      time: h.time,
      author: h.kind === 'author' ? h.name : '',
      summary: h.name,
      short: '',
      row: -1,
      r: hubRadius(h.count),
      head: h.head,
      count: h.count,
      owner: h.id,
    }
  })
  const hubById = new Map(hubNodes.map(h => [h.id, h]))

  // Seed every lobe as a spiral in history order: the newest commit sits at the hub and older
  // ones wind outward, so a parent and its child start beside each other. A phyllotaxis disc
  // spreads them evenly but destroys that adjacency, and the springs then have to pull a long
  // chord for every step in history, which is what turns a graph into a hairball.
  const taken = new Map<string, number>()
  const spin = new Map<string, number>()
  for (const nd of nodes) {
    const hub = nd.owner ? hubById.get(nd.owner) : undefined
    if (!hub) {
      // No refs in the window (a detached head, say): the same steady spiral, centred, with no
      // label. History order still decides who sits beside whom.
      const i = nd.row
      const rad = 22 * Math.sqrt(i + 1)
      const turn = (spin.get('') ?? 0) + 18 / Math.max(12, rad)
      spin.set('', turn)
      nd.x = Math.cos(turn) * rad
      nd.y = Math.sin(turn) * rad
      continue
    }
    const count = Math.max(1, hub.count ?? 1)
    const j = taken.get(hub.id) ?? 0
    taken.set(hub.id, j + 1)
    // A spiral whose arc step is constant: the newest commit is at the hub, older ones wind out
    // at a steady 18px so a parent and its child always start next to each other.
    const rad = lobeRadius(count) * Math.sqrt((j + 0.5) / count)
    const turn = (spin.get(hub.id) ?? 0) + 18 / Math.max(12, rad)
    spin.set(hub.id, turn)
    nd.x = hub.x + Math.cos(turn) * rad
    nd.y = hub.y + Math.sin(turn) * rad
    nd.orbit = lobeRadius(count)
  }

  // Merged refs are annotation: a small marker a badge-width from its tip commit, with every
  // ref that points at the same commit folded into one. It takes no part in the layout, so forty
  // of them cannot drag the picture around, and it is only drawn when the reader is close enough
  // to read its name. Only the ref map has them: a person is not a landmark on anybody's commit.
  const mergedRefs = group === 'ref'
    ? hubSpecs(used)
      .filter(h => (counts.get('ref:' + h.name) ?? 0) === 0)
      .slice(0, Math.max(0, MAP_REFS_MAX - plans.length))
    : []
  const byTip = new Map<string, HubSpec[]>()
  for (const h of mergedRefs) {
    const list = byTip.get(h.tip)
    if (list) list.push(h)
    else byTip.set(h.tip, [h])
  }
  const groups = [...byTip.values()]
  const satAt = (i: number) => ({ angle: -Math.PI / 2 + (i % 8) * (Math.PI / 4), dist: 15 })
  const satellites: MapNode[] = groups.map((list, i) => {
    const h = list[0]
    const { angle, dist } = satAt(i)
    const tip = at.has(h.tip) ? nodes[at.get(h.tip)!] : undefined
    return {
      id: 'ref:' + h.name,
      kind: h.kind,
      name: h.name,
      names: list.length > 1 ? list.map(x => x.name) : undefined,
      tip: h.tip,
      x: (tip?.x ?? 0) + Math.cos(angle) * dist,
      y: (tip?.y ?? 0) + Math.sin(angle) * dist,
      angle,
      lane: h.lane,
      time: h.time,
      author: '',
      summary: h.name,
      short: '',
      row: -1,
      r: 7,
      head: h.head,
      count: 0,
      owner: 'ref:' + h.name,
      ghost: true,
    }
  })

  for (const h of [...hubNodes, ...satellites]) {
    if (h.tip) edges.push({ a: h.id, b: h.tip, kind: 'ref' })
  }

  const all = [...nodes, ...hubNodes, ...satellites]
  const layout: MapLayout = {
    nodes: all,
    edges,
    total: rows.length,
    group,
    refs: refTotal,
    authors: authorTotal,
    at: new Map(all.map((nd, i) => [nd.id, i])),
  }
  settleMap(layout)

  // The tip commit has moved during the settle, so every marker follows it once more. It sits a
  // badge-width away on the side its label grows towards: close enough to read as attached to
  // that dot, far enough not to cover it.
  groups.forEach((list, i) => {
    const { angle, dist } = satAt(i)
    const idx = at.get(list[0].tip)
    const tip = idx === undefined ? undefined : nodes[idx]
    if (!tip) return
    satellites[i].x = tip.x + Math.cos(angle) * dist
    satellites[i].y = tip.y + Math.sin(angle) * dist
    satellites[i].angle = angle
  })
  return layout
}

/** Fresh velocities, all at rest. */
export function makeVel(n: number): MapVel {
  return { vx: new Float64Array(n), vy: new Float64Array(n) }
}

type Grid = {
  cols: number
  rows: number
  head: Int32Array
  next: Int32Array
  cell: Int32Array
}

function buildGrid(nodes: MapNode[], size: number): Grid {
  let minX = Infinity, minY = Infinity
  for (const nd of nodes) {
    if (nd.x < minX) minX = nd.x
    if (nd.y < minY) minY = nd.y
    // The max only needs to cover the cell index; two extra cells spare a bounds check.
  }
  let maxX = -Infinity, maxY = -Infinity
  for (const nd of nodes) {
    if (nd.x > maxX) maxX = nd.x
    if (nd.y > maxY) maxY = nd.y
  }
  const cols = Math.max(1, Math.floor((maxX - minX) / size) + 1)
  const rows = Math.max(1, Math.floor((maxY - minY) / size) + 1)
  const head = new Int32Array(cols * rows).fill(-1)
  const next = new Int32Array(nodes.length)
  const cell = new Int32Array(nodes.length)
  for (let i = 0; i < nodes.length; i++) {
    const nd = nodes[i]
    const cx = Math.min(cols - 1, Math.max(0, Math.floor((nd.x - minX) / size)))
    const cy = Math.min(rows - 1, Math.max(0, Math.floor((nd.y - minY) / size)))
    const c = cy * cols + cx
    cell[i] = c
    next[i] = head[c]
    head[c] = i
  }
  return { cols, rows, head, next, cell }
}

/**
 * One step of the layout. `alpha` is the remaining heat (0..1); it scales the forces, so a
 * disturbed map eases back instead of snapping. Hubs are fixed: they are the map's frame.
 */
export function stepMap(layout: MapLayout, vel: MapVel, alpha: number): void {
  const nodes = layout.nodes
  const n = nodes.length
  if (!n) return
  const at = layout.at ?? (layout.at = new Map(nodes.map((nd, i) => [nd.id, i])))
  const fx = new Float64Array(n)
  const fy = new Float64Array(n)
  const fixed = (nd: MapNode) => nd.kind !== 'commit' || !!layout.pinned?.has(nd.id)
  /**
   * Grouping history by author turns nearly every link into a bridge, because a team hands a
   * branch back and forth. At full spring strength those bridges haul the lobes into each other
   * and the picture becomes one smear, so a bridge is a long, weak thread: it stays visible as
   * the truth of who followed whom without deciding where anybody sits.
   */
  const bridges = layout.group === 'author'

  // Short-range repulsion through a bucket grid: only nodes within one cell (one link length)
  // are compared, which is what keeps 1,000 commits affordable.
  const grid = buildGrid(nodes, MAP_CELL)
  const r2 = MAP_REPEL * MAP_REPEL
  for (let i = 0; i < n; i++) {
    const cx = grid.cell[i] % grid.cols
    const cy = (grid.cell[i] / grid.cols) | 0
    for (let oy = -1; oy <= 1; oy++) {
      const y = cy + oy
      if (y < 0 || y >= grid.rows) continue
      for (let ox = -1; ox <= 1; ox++) {
        const x = cx + ox
        if (x < 0 || x >= grid.cols) continue
        for (let j = grid.head[y * grid.cols + x]; j >= 0; j = grid.next[j]) {
          if (j <= i) continue
          if (nodes[i].ghost || nodes[j].ghost) continue
          const dx = nodes[j].x - nodes[i].x
          const dy = nodes[j].y - nodes[i].y
          const d2 = dx * dx + dy * dy
          if (d2 >= r2 || d2 < 1e-4) continue
          const d = Math.sqrt(d2)
          const f = (62 * (1 - d / MAP_REPEL)) / d
          fx[i] -= dx * f
          fy[i] -= dy * f
          fx[j] += dx * f
          fy[j] += dy * f
        }
      }
    }
  }

  // History links are springs. The displacement per tick is capped so a long merge edge (the
  // commit that joins two lobes) pulls gently instead of folding the whole map toward itself.
  for (const e of layout.edges) {
    const i = at.get(e.a)
    const j = at.get(e.b)
    if (i === undefined || j === undefined || i === j) continue
    const a = nodes[i], b = nodes[j]
    if (a.ghost || b.ghost) continue
    let dx = b.x - a.x
    let dy = b.y - a.y
    let d = Math.hypot(dx, dy)
    if (d < 1e-3) {
      // Two nodes exactly on top of each other: split them along a seeded direction.
      const ang = hash01(a.id + b.id) * Math.PI * 2
      dx = Math.cos(ang)
      dy = Math.sin(ang)
      d = 1
    }
    const ideal = e.kind === 'ref' ? 18 : bridges && a.owner !== b.owner ? 52 : MAP_LINK
    const stiff = e.kind === 'ref' ? 0.05 : bridges && a.owner !== b.owner ? 0.012 : 0.038
    const corr = Math.max(-3.2, Math.min(3.2, (d - ideal) * stiff))
    const ux = dx / d, uy = dy / d
    fx[i] += ux * corr
    fy[i] += uy * corr
    fx[j] -= ux * corr
    fy[j] -= uy * corr
  }

  // Tether each lobe to its hub: free inside its orbit, pulled back outside it, plus a very
  // weak centring pull so a map with no hubs cannot drift away.
  for (let i = 0; i < n; i++) {
    const nd = nodes[i]
    const hubIdx = nd.owner ? at.get(nd.owner) : undefined
    if (hubIdx !== undefined && hubIdx !== i && nd.kind === 'commit') {
      const hub = nodes[hubIdx]
      const dx = nd.x - hub.x
      const dy = nd.y - hub.y
      const d = Math.hypot(dx, dy)
      const orbit = nd.orbit ?? 120
      if (d > orbit && d > 0.001) {
        // In a people map the tether is what keeps a lobe a lobe: without a firm hold the
        // collision pass wins and three puff balls grow until they touch.
        const pull = bridges
          ? Math.min(12, (d - orbit) * 0.16)
          : Math.min(4.2, (d - orbit) * 0.03)
        fx[i] -= (dx / d) * pull
        fy[i] -= (dy / d) * pull
      }
    }
    fx[i] -= nd.x * 0.0006
    fy[i] -= nd.y * 0.0006
  }

  const damp = 0.78
  for (let i = 0; i < n; i++) {
    const nd = nodes[i]
    if (fixed(nd)) {
      vel.vx[i] = 0
      vel.vy[i] = 0
      continue
    }
    vel.vx[i] = (vel.vx[i] + fx[i] * alpha) * damp
    vel.vy[i] = (vel.vy[i] + fy[i] * alpha) * damp
    const speed = Math.hypot(vel.vx[i], vel.vy[i])
    if (speed > 6) {
      vel.vx[i] *= 6 / speed
      vel.vy[i] *= 6 / speed
    }
    nd.x += vel.vx[i]
    nd.y += vel.vy[i]
  }

  separate(layout)
}

/**
 * Guarantee that no two dots overlap. Repulsion is a force and forces lose to a dense cluster;
 * this pass is a positional correction, so the smallest gap is a property of the layout rather
 * than a hope. A hub never moves, so its neighbours do all of the moving.
 */
function separate(layout: MapLayout): void {
  const nodes = layout.nodes
  const n = nodes.length
  if (n < 2) return
  const grid = buildGrid(nodes, MAP_REPEL)
  for (let i = 0; i < n; i++) {
    const cx = grid.cell[i] % grid.cols
    const cy = (grid.cell[i] / grid.cols) | 0
    for (let oy = -1; oy <= 1; oy++) {
      const y = cy + oy
      if (y < 0 || y >= grid.rows) continue
      for (let ox = -1; ox <= 1; ox++) {
        const x = cx + ox
        if (x < 0 || x >= grid.cols) continue
        for (let j = grid.head[y * grid.cols + x]; j >= 0; j = grid.next[j]) {
          if (j <= i) continue
          const a = nodes[i], b = nodes[j]
          if (a.ghost || b.ghost) continue
          const min = (a.r + b.r) * 1.35
          let dx = b.x - a.x
          let dy = b.y - a.y
          let d = Math.hypot(dx, dy)
          if (d >= min) continue
          if (d < 1e-3) {
            const ang = hash01(a.id + b.id) * Math.PI * 2
            dx = Math.cos(ang)
            dy = Math.sin(ang)
            d = 1
          }
          const push = (min - d) / 2
          const ux = (dx / d) * push
          const uy = (dy / d) * push
          const aFixed = a.kind !== 'commit' || !!layout.pinned?.has(a.id)
          const bFixed = b.kind !== 'commit' || !!layout.pinned?.has(b.id)
          if (!aFixed && !bFixed) {
            a.x -= ux; a.y -= uy
            b.x += ux; b.y += uy
          } else if (!aFixed) {
            a.x -= ux * 2; a.y -= uy * 2
          } else if (!bFixed) {
            b.x += ux * 2; b.y += uy * 2
          }
        }
      }
    }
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

/** Run the layout to rest in place. Deterministic, so tests can compare two runs. */
export function settleMap(layout: MapLayout, steps = 240): MapLayout {
  const vel = makeVel(layout.nodes.length)
  let alpha = 1
  for (let i = 0; i < steps && alpha > MAP_ALPHA_MIN; i++) {
    stepMap(layout, vel, alpha)
    alpha *= 0.972
  }
  return layout
}

/** Run a copy of the layout to rest. */
export function simulate(layout: MapLayout, opts: { steps?: number } = {}): MapLayout {
  const copy: MapLayout = {
    total: layout.total,
    edges: layout.edges,
    nodes: layout.nodes.map(nd => ({ ...nd })),
  }
  return settleMap(copy, Math.max(1, Math.round(opts.steps ?? 240)))
}

/** Bounding box of a layout. */
export function mapExtent(layout: MapLayout) {
  return nodeExtent(layout.nodes)
}

/** Bounding box of a set of nodes. Annotation markers take no part in it. */
export function nodeExtent(nodes: MapNode[]) {
  const shown = nodes.filter(n => !n.ghost)
  if (!shown.length) return { minX: 0, maxX: 1, minY: 0, maxY: 1 }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const n of shown) {
    if (n.x < minX) minX = n.x
    if (n.x > maxX) maxX = n.x
    if (n.y < minY) minY = n.y
    if (n.y > maxY) maxY = n.y
  }
  return { minX, maxX, minY, maxY }
}

/** Widest edge in the layout, and the closest pair: what the tests assert on. */
export function mapSpacing(layout: MapLayout): { maxEdge: number; minPair: number } {
  const at = layout.at ?? new Map(layout.nodes.map((n, i) => [n.id, i]))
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

/**
 * Find a branch, tag or commit by name. Hubs win ties because "main" usually means the branch,
 * not the commit whose message happens to start with it; within commits a SHA prefix beats a
 * message, and a newer commit beats an older one.
 */
export function findInMap(layout: MapLayout, query: string, limit = 8): MapNode[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const hits: { nd: MapNode; score: number }[] = []
  for (const nd of layout.nodes) {
    let score = 0
    if (nd.kind !== 'commit') {
      const names = [nd.name ?? '', ...(nd.names ?? [])].map(s => s.toLowerCase())
      for (const name of names) {
        if (name === q) score = Math.max(score, 100)
        else if (name.startsWith(q)) score = Math.max(score, 80)
        else if (name.includes(q)) score = Math.max(score, 55)
      }
    } else {
      const summary = nd.summary.toLowerCase()
      if (nd.short.toLowerCase().startsWith(q) || nd.id.toLowerCase().startsWith(q)) score = 90
      else if (summary.startsWith(q)) score = 70
      else if (summary.includes(q)) score = 45
      else if (nd.author.toLowerCase().includes(q)) score = 20
    }
    if (score) hits.push({ nd, score })
  }
  hits.sort((a, b) => b.score - a.score || b.nd.time - a.nd.time)
  return hits.slice(0, limit).map(h => h.nd)
}
