import { describe, expect, it } from 'vitest'
import type { CommitRow, RefLabel } from './api'
import {
  buildMap, findInMap, hash01, makeVel, mapExtent, mapSpacing, stepMap, MAP_AUTHORS_MAX,
  MAP_LIMIT_DEFAULT, type MapLayout, type MapNode,
} from './map'

const ref = (name: string, kind: RefLabel['kind'] = 'branch', head = false): RefLabel => ({ name, kind, head })

const row = (
  id: string,
  parents: string[] = [],
  refs: RefLabel[] = [],
  time = 0,
  lane = 0,
  author = 'Ada',
): CommitRow => ({
  id, short: id.slice(0, 7), summary: 's ' + id, body: '', author, time, refs,
  lane, pass: [], merge_in: [], from_above: false, to_parents: [], parents,
})

/** A straight history: each commit is the parent of the one above it. */
const line = (n: number, refs: RefLabel[] = []) =>
  Array.from({ length: n }, (_, i) => row('c' + i, i < n - 1 ? ['c' + (i + 1)] : [], i === 0 ? refs : [], n - i))

const commits = (l: MapLayout) => l.nodes.filter(n => n.kind === 'commit')
const hubs = (l: MapLayout) => l.nodes.filter(n => n.kind !== 'commit')
const ownerOf = (l: MapLayout, id: string) => l.nodes.find(n => n.id === id)?.owner

/** One merge every 20 commits, each side branch carrying a merge commit and its own ref. */
function branchy() {
  const rows: CommitRow[] = []
  for (let i = 0; i < 120; i++) {
    const parents = i < 119 ? ['c' + (i + 1)] : []
    if (i % 20 === 0 && i < 110) parents.push('b' + i)
    rows.push(row('c' + i, parents, i === 0 ? [ref('main', 'branch', true)] : [], 300 - i, 0))
    if (i % 20 === 0 && i < 110) {
      rows.push(row('b' + i, [], [ref('side' + i)], 300 - i + 0.5, 1))
    }
  }
  return rows
}

describe('map input', () => {
  it('caps the drawn commits and counts the rest', () => {
    const rows = Array.from({ length: 20 }, (_, i) => row('c' + i, [], [], 100 - i))
    const m = buildMap(rows, 5)
    expect(commits(m)).toHaveLength(5)
    expect(m.total).toBe(20)
    expect(commits(m)[0].id).toBe('c0')
  })

  it('links a commit to a parent that is on the map', () => {
    const m = buildMap([row('b', ['a']), row('a', [])])
    expect(m.edges).toEqual([{ a: 'b', b: 'a', kind: 'parent' }])
  })

  it('drops a link to a parent outside the page instead of dangling it', () => {
    const m = buildMap([row('b', ['gone']), row('a', [])])
    expect(m.edges).toHaveLength(0)
  })

  it('handles an empty history', () => {
    const empty = buildMap([], MAP_LIMIT_DEFAULT)
    expect(empty.nodes).toHaveLength(0)
    expect(empty.total).toBe(0)
  })
})

describe('hubs', () => {
  it('makes one hub per local branch and tag, HEAD first', () => {
    const m = buildMap(line(6, [ref('main', 'branch', true), ref('release-1', 'tag')]))
    expect(hubs(m).map(h => h.name)).toEqual(['main', 'release-1'])
    expect(hubs(m)[0].head).toBe(true)
    expect(hubs(m)[1].kind).toBe('tag')
  })

  it('does not put origin/main beside main saying the same thing', () => {
    const m = buildMap(line(6, [ref('main', 'branch', true), ref('origin/main', 'remote')]))
    expect(hubs(m).map(h => h.name)).toEqual(['main'])
  })

  it('keeps a remote branch when there is no local one', () => {
    const m = buildMap(line(6, [ref('origin/dev', 'remote')]))
    expect(hubs(m).map(h => h.name)).toEqual(['origin/dev'])
  })

  it('shows every ref that owns history, and groups the merged ones', () => {
    const tags = Array.from({ length: 30 }, (_, i) => ref('v' + i, 'tag'))
    const m = buildMap(line(40, tags))
    // All those tags point at one commit, so they share one marker instead of 30 labels.
    const sats = hubs(m).filter(h => h.count === 0)
    expect(sats).toHaveLength(1)
    expect(sats[0].names).toHaveLength(29)
    // The one tag that owns the history is on the ring.
    expect(hubs(m).filter(h => (h.count ?? 0) > 0)).toHaveLength(1)
  })

  it('keeps thirty merged branches findable instead of dropping all but twelve', () => {
    const rows = line(40, [ref('main', 'branch', true)])
    for (let i = 0; i < 30; i++) rows[20].refs.push(ref('topic/' + i))
    const m = buildMap(rows)
    // They all sit on one commit, so they are one marker that knows every name.
    const sat = hubs(m).find(h => h.count === 0)!
    expect(sat.names).toHaveLength(30)
    expect(findInMap(m, 'topic/29')[0].id).toBe(sat.id)
  })

  it('links a hub to the commit it points at', () => {
    const m = buildMap(line(6, [ref('main', 'branch', true)]))
    const hub = hubs(m)[0]
    expect(m.edges).toContainEqual({ a: hub.id, b: 'c0', kind: 'ref' })
  })
})

describe('ownership', () => {
  it('keeps shared history with HEAD and gives a branch only its own commits', () => {
    const m = buildMap([
      row('m0', ['m1'], [ref('main', 'branch', true)]),
      row('m1', ['m2']),
      row('m2', []),
      row('f0', ['m1'], [ref('feature')]),
    ])
    expect(ownerOf(m, 'm0')).toBe('ref:main')
    expect(ownerOf(m, 'm1')).toBe('ref:main')
    expect(ownerOf(m, 'm2')).toBe('ref:main')
    expect(ownerOf(m, 'f0')).toBe('ref:feature')
    expect(hubs(m).find(h => h.name === 'main')?.count).toBe(3)
    expect(hubs(m).find(h => h.name === 'feature')?.count).toBe(1)
  })

  it('gives a fully merged branch an empty lobe instead of the whole history again', () => {
    const m = buildMap([
      row('m0', ['m1'], [ref('main', 'branch', true)]),
      row('m1', [], [ref('feature')]),
    ])
    expect(hubs(m).find(h => h.name === 'feature')?.count).toBe(0)
  })

  it('keeps a fully merged ref on the map, pinned beside its tip commit', () => {
    const m = buildMap([
      row('m0', ['m1'], [ref('main', 'branch', true)]),
      row('m1', [], [ref('feature')]),
    ])
    // Nothing is dropped: a merged ref that vanished could never be found or opened.
    const hub = hubs(m).find(h => h.name === 'feature')
    expect(hub).toBeTruthy()
    expect(hub!.count).toBe(0)
    const tip = m.nodes.find(n => n.id === 'm1')!
    expect(Math.hypot(hub!.x - tip.x, hub!.y - tip.y)).toBeLessThan(80)
    expect(m.edges).toContainEqual({ a: hub!.id, b: 'm1', kind: 'ref' })
  })

  it('groups the refs that point at one commit into a single marker', () => {
    const m = buildMap([
      row('m0', ['m1'], [ref('main', 'branch', true)]),
      row('m1', [], [ref('feature'), ref('v1', 'tag')]),
    ])
    const sats = hubs(m).filter(h => h.count === 0)
    expect(sats).toHaveLength(1)
    expect(sats[0].names).toEqual(['feature', 'v1'])
  })

  it('keeps merged refs on different commits apart', () => {
    const m = buildMap([
      row('m0', ['m1'], [ref('main', 'branch', true)]),
      row('m1', ['m2'], [ref('a')]),
      row('m2', [], [ref('b')]),
    ])
    const sats = hubs(m).filter(h => h.count === 0)
    expect(sats.map(h => h.name)).toEqual(['a', 'b'])
    // Each one belongs to its own tip, so neither is drawn far from the dot it names.
    for (const [name, tipId] of [['a', 'm1'], ['b', 'm2']]) {
      const hub = sats.find(h => h.name === name)!
      const tip = m.nodes.find(n => n.id === tipId)!
      expect(Math.hypot(hub.x - tip.x, hub.y - tip.y)).toBeLessThan(80)
    }
    expect(sats[0].x === sats[1].x && sats[0].y === sats[1].y).toBe(false)
  })

  it('gives the shared mainline to the trunk, not to whatever branch is checked out', () => {
    const m = buildMap([
      row('f0', ['m1'], [ref('feature', 'branch', true)]),
      row('m1', ['m2'], [ref('main')]),
      row('m2', []),
    ])
    expect(ownerOf(m, 'm1')).toBe('ref:main')
    expect(ownerOf(m, 'm2')).toBe('ref:main')
    expect(ownerOf(m, 'f0')).toBe('ref:feature')
    expect(hubs(m).find(h => h.name === 'main')?.count).toBe(2)
    expect(hubs(m).find(h => h.name === 'feature')?.count).toBe(1)
  })

  it('owns itself: a hub can be framed without chasing an owner', () => {
    const m = buildMap(line(6, [ref('main', 'branch', true)]))
    const hub = hubs(m)[0]
    expect(hub.owner).toBe(hub.id)
  })
})

describe('layout', () => {
  it('pins the hubs and gives every commit a finite place', () => {
    const m = buildMap(branchy(), 200)
    const ringed = hubs(m).filter(h => (h.count ?? 0) > 0)
    const ring = ringed.length <= 1 ? 0 : 150 + 22 * ringed.length
    for (const h of ringed) expect(Math.hypot(h.x, h.y)).toBeCloseTo(ring, 6)
    for (const nd of commits(m)) {
      expect(Number.isFinite(nd.x)).toBe(true)
      expect(Number.isFinite(nd.y)).toBe(true)
    }
  })

  it('does not let a dot sit on top of another', () => {
    const m = buildMap(branchy(), 200)
    const { minPair } = mapSpacing(m)
    expect(minPair).toBeGreaterThan(6)
  })

  it('keeps a lobe near its hub', () => {
    const m = buildMap(branchy(), 200)
    const at = new Map(m.nodes.map(n => [n.id, n]))
    for (const nd of commits(m)) {
      const hub = at.get(nd.owner ?? '')
      expect(hub).toBeTruthy()
      expect(Math.hypot(nd.x - hub!.x, nd.y - hub!.y)).toBeLessThan(nd.orbit! * 1.8)
    }
  })

  it('does not let one long merge edge fold the whole map', () => {
    // A 300-commit line with a bridge from the newest commit to one 260 rows back. A solver that
    // pulls on every link equally folds the line into a thread to satisfy that one edge.
    const rows = line(300).map((r, i) => (i === 0 ? { ...r, parents: ['c1', 'c260'] } : r))
    const m = buildMap(rows, 300)
    const { maxEdge, minPair } = mapSpacing(m)
    expect(minPair).toBeGreaterThan(6)
    // The map still reads as a disc, not a thread wound around one link.
    const e = mapExtent(m)
    const w = e.maxX - e.minX
    const h = e.maxY - e.minY
    expect(Math.min(w, h) / Math.max(w, h)).toBeGreaterThan(0.45)
    expect(w).toBeLessThan(2600)
    expect(h).toBeLessThan(2600)
    // Most links are still short links; the bridge is one outlier, not the shape of everything.
    const at = new Map(m.nodes.map(n => [n.id, n]))
    const lens = m.edges
      .map(ed => Math.hypot(at.get(ed.a)!.x - at.get(ed.b)!.x, at.get(ed.a)!.y - at.get(ed.b)!.y))
      .sort((a, b) => a - b)
    expect(lens[Math.floor(lens.length * 0.9)]).toBeLessThan(200)
    expect(maxEdge).toBeLessThan(Math.hypot(w, h))
  })

  it('is deterministic: the same history gives the same picture', () => {
    const a = buildMap(branchy(), 200)
    const b = buildMap(branchy(), 200)
    expect(a.nodes.map(n => [n.x, n.y])).toEqual(b.nodes.map(n => [n.x, n.y]))
  })

  it('does not move a pinned commit', () => {
    const m = buildMap(line(20, [ref('main', 'branch', true)]), 20)
    const nd = commits(m)[3]
    nd.x = 900
    nd.y = -400
    m.pinned = new Set([nd.id])
    stepMap(m, makeVel(m.nodes.length), 1)
    expect(nd.x).toBe(900)
    expect(nd.y).toBe(-400)
  })

  it('gives a lone commit with no refs a finite place', () => {
    const m = buildMap([row('only')])
    expect(m.nodes).toHaveLength(1)
    expect(Number.isFinite(m.nodes[0].x)).toBe(true)
    expect(Number.isFinite(m.nodes[0].y)).toBe(true)
  })
})

describe('find', () => {
  const m = buildMap([
    row('a0', ['a1'], [ref('main', 'branch', true)]),
    row('a1', [], [ref('feature/login')]),
  ])

  it('finds a branch by name and prefers it over a commit message', () => {
    expect(findInMap(m, 'main')[0].name).toBe('main')
    expect(findInMap(m, 'feat')[0].name).toBe('feature/login')
  })

  it('finds a commit by SHA prefix, summary and author', () => {
    expect(findInMap(m, 'a0')[0].id).toBe('a0')
    expect(findInMap(m, 's a1')[0].id).toBe('a1')
    expect(findInMap(m, 'ada')).toHaveLength(2)
  })

  it('finds a grouped ref by a name that is not its label', () => {
    const g = buildMap([
      row('m0', ['m1'], [ref('main', 'branch', true)]),
      row('m1', [], [ref('feature'), ref('release-2', 'tag')]),
    ])
    expect(findInMap(g, 'release-2')[0].name).toBe('feature')
  })

  it('is empty for a blank query and caps the list', () => {
    expect(findInMap(m, '   ')).toEqual([])
    expect(findInMap(m, 'a', 1)).toHaveLength(1)
  })

  it('never returns a match that is not a node on the map', () => {
    const ids = new Set(m.nodes.map(n => n.id))
    for (const hit of findInMap(m, 'a')) expect(ids.has(hit.id)).toBe(true)
  })
})

describe('people', () => {
  /** Three authors, with the first one writing most of a straight history. */
  function team() {
    const rows: CommitRow[] = []
    for (let i = 0; i < 30; i++) {
      const author = i % 3 === 0 ? 'Ada' : i % 3 === 1 ? 'Grace' : 'Linus'
      rows.push(row('c' + i, i < 29 ? ['c' + (i + 1)] : [], i === 0 ? [ref('main', 'branch', true)] : [], 60 - i, 0, author))
    }
    return rows
  }

  it('gives every commit to the person who wrote it, with no walk and no sharing', () => {
    const m = buildMap(team(), 100, { group: 'author' })
    expect(m.group).toBe('author')
    const byName = new Map(hubs(m).map(h => [h.name, h]))
    expect([...byName.keys()].sort()).toEqual(['Ada', 'Grace', 'Linus'])
    // Ten commits each, and every one of them is owned by its own author's hub.
    for (const h of hubs(m)) expect(h.count).toBe(10)
    for (const nd of commits(m)) expect(nd.owner).toBe('author:' + nd.author)
    expect(commits(m).every(nd => nd.owner === 'author:' + nd.author)).toBe(true)
  })

  it('colours a person’s lobe as one thing', () => {
    const m = buildMap(team(), 100, { group: 'author' })
    const laneOf = new Map(hubs(m).map(h => [h.id, h.lane]))
    for (const nd of commits(m)) expect(nd.lane).toBe(laneOf.get(nd.owner!))
    // Three people, three colours.
    expect(new Set(hubs(m).map(h => h.lane)).size).toBe(3)
  })

  it('keeps the lobes clear of each other on the ring', () => {
    const m = buildMap(team(), 100, { group: 'author' })
    const sphere = (h: MapNode) => 26 + 10 * Math.sqrt(h.count ?? 1)
    for (let i = 0; i < hubs(m).length; i++) {
      for (let j = i + 1; j < hubs(m).length; j++) {
        const a = hubs(m)[i], b = hubs(m)[j]
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan((sphere(a) + sphere(b)) * 0.98)
      }
    }
  })

  it('keeps the parent links, so a lobe still looks like the history it holds', () => {
    const m = buildMap(team(), 100, { group: 'author' })
    const links = m.edges.filter(e => e.kind === 'parent')
    expect(links).toHaveLength(29)
    // The link that crosses from one person's lobe to another is the interesting one.
    const at = new Map(m.nodes.map(n => [n.id, n]))
    const cross = links.filter(e => at.get(e.a)!.owner !== at.get(e.b)!.owner)
    expect(cross.length).toBeGreaterThan(0)
  })

  it('folds a long tail of one-commit authors into a single hub', () => {
    const rows = line(20)
    for (let i = 0; i < 14; i++) rows[i].author = 'drive-by-' + i
    const m = buildMap(rows, 100, { group: 'author' })
    const people = hubs(m)
    expect(people.length).toBeLessThanOrEqual(MAP_AUTHORS_MAX)
    const folded = people.find(h => (h.name ?? '').endsWith('others'))!
    // Ada keeps her own hub; everyone past the ninth stays on the ring only through this one.
    const tail = 15 - MAP_AUTHORS_MAX + 1
    expect(folded.names).toHaveLength(tail)
    expect(folded.count).toBe(tail)
    // Still findable by a name it does not carry as its label.
    const hidden = folded.names![0]
    expect(people.every(h => h.name !== hidden)).toBe(true)
    expect(findInMap(m, hidden)[0].id).toBe(folded.id)
    expect(m.authors).toBe(15)
  })

  it('is the same picture on every open', () => {
    const a = buildMap(team(), 100, { group: 'author' })
    const b = buildMap(team(), 100, { group: 'author' })
    expect(a.nodes.map(n => [n.id, n.x.toFixed(4), n.y.toFixed(4)]))
      .toEqual(b.nodes.map(n => [n.id, n.x.toFixed(4), n.y.toFixed(4)]))
  })

  it('has no ref markers, because a person is not a landmark on somebody’s commit', () => {
    const m = buildMap(team(), 100, { group: 'author' })
    expect(m.nodes.some(n => n.ghost)).toBe(false)
    expect(m.refs).toBe(0)
    expect(m.nodes.every(n => n.kind !== 'branch' && n.kind !== 'tag')).toBe(true)
  })

  it('still groups by ref when asked', () => {
    const m = buildMap(team(), 100)
    expect(m.group).toBe('ref')
    expect(hubs(m).some(h => h.kind === 'branch')).toBe(true)
  })
})

describe('hash', () => {
  it('is stable and inside the unit interval', () => {
    const a = hash01('deadbeef'), b = hash01('deadbeef')
    expect(a).toBe(b)
    expect(a).toBeGreaterThanOrEqual(0)
    expect(a).toBeLessThan(1)
    expect(hash01('deadbeee')).not.toBe(a)
  })
})
