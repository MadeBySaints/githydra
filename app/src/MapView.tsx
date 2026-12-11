import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ago, type CommitRow } from './api'
import {
  buildMap, cool, findInMap, makeVel, mapExtent, nodeExtent, reheat, stepMap,
  MAP_LIMIT_DEFAULT, type MapGroup, type MapLayout, type MapNode,
} from './map'
import {
  clamp, easeView, fitView, focusOn, glide, panBy, panSpeed, speedAtRest, toWorld, viewAtRest, visible,
  wheelScale, zoomAt, type View,
} from './mapnav'

/** Theme values the canvas needs, read once per theme change (canvas cannot read CSS variables). */
type Theme = {
  lanes: string[]
  line: string
  text: string
  soft: string
  faint: string
  face: string
  gold: string
  dim: number
}

function readTheme(): Theme {
  const cs = getComputedStyle(document.documentElement)
  const get = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback
  const lanes: string[] = []
  for (let i = 0; i < 10; i++) lanes.push(get(`--lane-${i}`, '#888'))
  return {
    lanes,
    line: get('--line', '#333'),
    text: get('--text', '#eee'),
    soft: get('--soft', '#ccc'),
    faint: get('--faint', '#777'),
    face: get('--bg', '#111'),
    gold: get('--gold', '#ffd166'),
    dim: 0.38,
  }
}

type Drag =
  | { kind: 'pan'; sx: number; sy: number; moved: number }
  | { kind: 'node'; id: string; sx: number; sy: number; moved: number }

const TAU = Math.PI * 2

/** Drawn radius in screen px: a hub stays legible when zoomed out, a commit stays a dot. */
const screenRadius = (nd: MapNode, scale: number) => {
  const r = nd.r * scale
  return nd.kind === 'commit' ? clamp(r, 1.25, 30) : clamp(r, 4, 34)
}

const truncate = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

/** The grouping the reader last chose, so the Map opens the way they left it. People is the
 * default: authorship divides history cleanly, where branches all share one mainline. */
const GROUP_KEY = 'githydra.map.group'
function readGroup(): MapGroup {
  try {
    return localStorage.getItem(GROUP_KEY) === 'ref' ? 'ref' : 'author'
  } catch {
    return 'author'
  }
}

/**
 * The Map view: the repository drawn as a living graph.
 *
 * Branches and tags are hubs pinned on a ring, each one's own commits orbiting it, joined by the
 * parent links the history really has. It is deliberately a different reading from Lanes: the
 * question here is what belongs to what, not where a commit sits in time. A hub can be opened to
 * frame its lobe, anything can be found and flown to, and a clicked dot opens an inspector with
 * the actions for that commit instead of jumping straight back to the list.
 *
 * One requestAnimationFrame loop owns the simulation, the view and the drawing. React holds the
 * panels and the search, so a pointer move or a wheel notch never re-renders the tree.
 */
export function MapView({ rows, limit = MAP_LIMIT_DEFAULT, selected, onOpen }: {
  rows: CommitRow[]
  limit?: number
  selected?: string | null
  onOpen: (id: string) => void
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const findRef = useRef<HTMLInputElement>(null)
  const [size, setSize] = useState({ w: 900, h: 600 })
  const [model, setModel] = useState<MapLayout | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [focus, setFocus] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const [busy, setBusy] = useState(true)
  const [group, setGroup] = useState<MapGroup>(readGroup)
  const [hud, setHud] = useState({ commits: 0, hubs: 0, refs: 0, merged: 0, authors: 0, loaded: 0 })

  const st = useRef({
    lay: null as MapLayout | null,
    vel: makeVel(0),
    view: { scale: 1, x: 0, y: 0 } as View,
    target: { scale: 1, x: 0, y: 0 } as View,
    heat: { alpha: 0 },
    drag: null as Drag | null,
    hover: null as string | null,
    speed: { x: 0, y: 0 },
    pan: null as { x: number; y: number; t: number } | null,
    theme: null as Theme | null,
    size: { w: 900, h: 600 },
    onOpen,
    selected: null as string | null,
    focus: null as string | null,
    dirty: true,
    touched: false,
    byId: new Map<string, MapNode>(),
    /** Starts the draw loop; swapped for the real one when the loop effect runs. */
    kick: () => {},
  })
  st.current.onOpen = onOpen
  st.current.focus = focus

  const activeId = picked ?? selected ?? null

  const byId = useMemo(() => new Map(rows.map(r => [r.id, r])), [rows])

  // Size follows the pane. Until the reader touches the map, a resize re-frames it.
  useLayoutEffect(() => {
    const el = wrap.current
    if (!el) return
    const fit = () => {
      const w = Math.max(320, el.clientWidth), h = Math.max(220, el.clientHeight)
      const s = st.current
      const old = s.size
      s.size = { w, h }
      if (s.lay && s.touched) {
        s.view = { ...s.view, x: s.view.x + (w - old.w) / 2, y: s.view.y + (h - old.h) / 2 }
        s.target = { ...s.view }
      } else if (s.lay) {
        s.view = fitView(mapExtent(s.lay), w, h, { pad: 80, max: 1.15 })
        s.target = { ...s.view }
      }
      s.dirty = true
      s.kick()
      setSize({ w, h })
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // A new history rebuilds the graph. The build happens after a paint so the overlay is visible
  // on a big history, and it settles synchronously before the first frame is drawn.
  useEffect(() => {
    let alive = true
    setBusy(true)
    setPicked(null)
    setFocus(null)
    setQuery('')
    const t = setTimeout(() => {
      if (!alive) return
      const lay = buildMap(rows, limit, { group })
      const s = st.current
      s.lay = lay
      s.vel = makeVel(lay.nodes.length)
      s.heat.alpha = 0
      s.byId = new Map(lay.nodes.map(nd => [nd.id, nd]))
      s.touched = false
      s.hover = null
      const target = fitView(mapExtent(lay), s.size.w, s.size.h, { pad: 80, max: 1.15 })
      // A short settle-in: the map arrives a touch wider than it belongs.
      s.view = { ...target, scale: target.scale * 0.88 }
      s.target = target
      s.dirty = true
      s.kick()
      setModel(lay)
      const refs = lay.refs ?? 0
      setHud({
        commits: lay.nodes.filter(nd => nd.kind === 'commit').length,
        hubs: lay.nodes.length - lay.nodes.filter(nd => nd.kind === 'commit').length,
        refs,
        merged: lay.nodes.filter(nd => nd.kind !== 'commit' && !nd.count).length,
        authors: lay.authors ?? 0,
        loaded: rows.length,
      })
      setBusy(false)
    }, 20)
    return () => { alive = false; clearTimeout(t) }
  }, [rows, limit, group])

  const switchGroup = (next: MapGroup) => {
    if (next === group) return
    setGroup(next)
    try { localStorage.setItem(GROUP_KEY, next) } catch { /* private mode */ }
  }

  // Theme colours are read once per theme change, not on every hover.
  useEffect(() => {
    const read = () => { st.current.theme = readTheme(); st.current.dirty = true; st.current.kick() }
    read()
    const o = new MutationObserver(read)
    o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] })
    return () => o.disconnect()
  }, [])

  // Selection lives in React but the canvas reads it from the loop's own state.
  useEffect(() => {
    const s = st.current
    s.selected = activeId
    s.dirty = true
    s.kick()
  }, [activeId])

  // ---- the one loop ----
  useEffect(() => {
    let raf = 0
    let last = performance.now()
    let running = false
    if (import.meta.env.DEV) (window as unknown as { __map?: unknown }).__map = st.current

    const draw = () => {
      const cv = canvas.current
      const s = st.current
      const lay = s.lay
      if (!cv || !lay) return
      const dpr = window.devicePixelRatio || 1
      const { w, h } = s.size
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr)
        cv.height = Math.round(h * dpr)
      }
      const g = cv.getContext('2d')
      if (!g) return
      const theme = s.theme ?? (s.theme = readTheme())
      const view = s.view
      const scale = view.scale
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)
      if (!lay.nodes.length) return

      const sx = (x: number) => x * scale + view.x
      const sy = (y: number) => y * scale + view.y
      const hover = s.hover
      const active = s.selected
      const focusId = s.focus
      const near = new Set<string>()
      if (hover) {
        near.add(hover)
        for (const e of lay.edges) {
          if (e.a === hover) near.add(e.b)
          if (e.b === hover) near.add(e.a)
        }
      }
      let inFocus: Set<string> | null = null
      if (focusId) {
        inFocus = new Set([focusId])
        for (const nd of lay.nodes) if (nd.owner === focusId) inFocus.add(nd.id)
      }
      const fade = (nd: MapNode) => {
        let f = 1
        if (inFocus && !inFocus.has(nd.id)) f *= 0.13
        if (hover && !near.has(nd.id)) f *= 0.45
        return f
      }

      // Links first: history links are soft bowed curves, a hub's link to its tip is a faint
      // dotted thread. Nothing is drawn brighter than the dots it joins. In a people map, the
      // link between two lobes is evidence rather than structure: it is drawn only when you
      // point at one end, so the default picture is clean puff balls instead of a web.
      const byPerson = lay.group === 'author'
      g.lineCap = 'round'
      for (const e of lay.edges) {
        const a = s.byId.get(e.a), b = s.byId.get(e.b)
        if (!a || !b) continue
        if (byPerson && a.owner !== b.owner) {
          const tid = e.a === active || e.a === hover ? e.a : e.b === active || e.b === hover ? e.b : null
          const inLens = inFocus ? inFocus.has(e.a) || inFocus.has(e.b) : false
          if (!tid && !inLens) continue
        }
        const ax = sx(a.x), ay = sy(a.y), bx = sx(b.x), by = sy(b.y)
        if ((ax < -24 && bx < -24) || (ax > w + 24 && bx > w + 24)) continue
        if ((ay < -24 && by < -24) || (ay > h + 24 && by > h + 24)) continue
        const alpha = Math.min(fade(a), fade(b))
        if (e.kind === 'ref') {
          // The thread from a merged marker to its dot only exists while the marker does.
          const ghost = a.ghost || b.ghost
          if (ghost && scale < 1.25 && e.a !== hover && e.b !== hover) continue
          g.globalAlpha = alpha * 0.4
          g.strokeStyle = theme.line
          g.lineWidth = 1
          g.setLineDash([2, 4])
          g.beginPath()
          g.moveTo(ax, ay)
          g.lineTo(bx, by)
          g.stroke()
          g.setLineDash([])
          continue
        }
        const d = Math.hypot(bx - ax, by - ay)
        const lit = !!hover && (e.a === hover || e.b === hover)
        g.globalAlpha = alpha * (lit ? 0.7 : theme.dim)
        g.strokeStyle = theme.lanes[a.lane % theme.lanes.length]
        g.lineWidth = lit ? 1.7 : 1.15
        // A slight, deterministic bow keeps parallel links from stacking into one line.
        const nx = d > 0.01 ? -(by - ay) / d : 0
        const ny = d > 0.01 ? (bx - ax) / d : 0
        const bow = Math.min(16, d * 0.09)
        g.beginPath()
        g.moveTo(ax, ay)
        g.quadraticCurveTo((ax + bx) / 2 + nx * bow, (ay + by) / 2 + ny * bow, bx, by)
        g.stroke()
      }
      g.setLineDash([])
      g.globalAlpha = 1

      // Dots.
      for (const nd of lay.nodes) {
        const r = screenRadius(nd, scale)
        if (!visible(view, w, h, nd.x, nd.y, r + 10)) continue
        const px = sx(nd.x), py = sy(nd.y)
        const col = theme.lanes[nd.lane % theme.lanes.length]
        const f = fade(nd)
        const isHover = hover === nd.id
        const isActive = active === nd.id
        if (nd.kind === 'commit') {
          // A faint bloom when zoomed in: at a distance the dots read as a field, close up each
          // one gets a little light around it.
          if (scale > 0.6) {
            g.globalAlpha = f * 0.13
            g.fillStyle = col
            g.beginPath()
            g.arc(px, py, r * 1.9, 0, TAU)
            g.fill()
          }
          g.globalAlpha = f
          g.fillStyle = col
          g.beginPath()
          g.arc(px, py, r, 0, TAU)
          g.fill()
          if (isActive || isHover) {
            g.globalAlpha = f
            g.strokeStyle = isActive ? theme.gold : theme.text
            g.lineWidth = isActive ? 1.8 : 1.2
            g.beginPath()
            g.arc(px, py, r + (isActive ? 3.4 : 2.6), 0, TAU)
            g.stroke()
          }
          continue
        }
        // A hub is the frame of the map: larger, glows, and a head branch carries a gold ring.
        // A merged ref is a landmark rather than a home, so it is drawn hollow: the same shape
        // as a hub but visibly not one.
        const sat = (nd.count ?? 0) === 0
        // A merged ref marker is annotation, not structure: it appears once the zoom is close
        // enough to read it, or when it is the thing you asked about.
        if (nd.ghost && scale < 1.25 && !isActive && !isHover) continue
        g.globalAlpha = sat ? f * 0.75 : f
        if (!sat && scale > 0.35) {
          g.shadowColor = col
          g.shadowBlur = 12 + r * 0.6
        }
        g.fillStyle = sat ? theme.face : col
        g.beginPath()
        g.arc(px, py, r, 0, TAU)
        g.fill()
        g.shadowBlur = 0
        if (sat) {
          g.strokeStyle = col
          g.lineWidth = 1.6
          g.beginPath()
          g.arc(px, py, Math.max(2.5, r - 1.5), 0, TAU)
          g.stroke()
        }
        if (nd.head) {
          g.strokeStyle = theme.gold
          g.lineWidth = 1.6
          g.beginPath()
          g.arc(px, py, r + 2.6, 0, TAU)
          g.stroke()
        }
        if (isActive) {
          g.strokeStyle = theme.gold
          g.lineWidth = 2
          g.beginPath()
          g.arc(px, py, r + 6, 0, TAU)
          g.stroke()
        }
      }
      g.globalAlpha = 1

      // Labels. Hubs always speak; commits only when they are the subject, a neighbour of one,
      // or the zoom is deep enough for their words not to turn into a grey wash.
      const boxes: { x: number; y: number; w: number; h: number }[] = []
      const fits = (x: number, y: number, tw: number, th: number) =>
        !boxes.some(b => x < b.x + b.w && x + tw > b.x && y < b.y + b.h && y + th > b.y)
      const label = (
        text: string,
        x: number,
        y: number,
        opts: { hub: boolean; alpha: number; align?: CanvasTextAlign },
      ) => {
        const align = opts.align ?? 'left'
        g.font = opts.hub ? '600 12px Inter, system-ui, sans-serif' : '11px Inter, system-ui, sans-serif'
        const tw = g.measureText(text).width
        const lo = align === 'center' ? tw / 2 + 4 : align === 'right' ? 4 : 4
        const hi = align === 'center' ? w - tw / 2 - 4 : align === 'right' ? w - 4 : w - tw - 6
        const tx = clamp(x, Math.min(lo, hi), Math.max(lo, hi))
        const bx = align === 'center' ? tx - tw / 2 : align === 'right' ? tx - tw : tx
        if (!fits(bx - 2, y - 8, tw + 4, 16)) return false
        boxes.push({ x: bx - 2, y: y - 8, w: tw + 4, h: 16 })
        g.globalAlpha = opts.alpha
        g.textAlign = align
        g.textBaseline = 'middle'
        g.lineJoin = 'round'
        g.strokeStyle = theme.face
        g.lineWidth = 3
        g.strokeText(text, tx, y)
        g.fillStyle = opts.hub ? theme.soft : theme.text
        g.fillText(text, tx, y)
        g.textAlign = 'left'
        g.globalAlpha = 1
        return true
      }
      // A hub is named beside its dot, the way a node is labelled on a real graph. The text
      // carries a dark halo, so it stays legible over the commits behind it and no leader line
      // has to cut across a lobe.
      const hubs = lay.nodes.filter(nd => nd.kind !== 'commit')
      for (const nd of hubs) {
        if (!visible(view, w, h, nd.x, nd.y, 40)) continue
        const sat = (nd.count ?? 0) === 0
        const a = nd.angle ?? -Math.PI / 2
        const right = Math.cos(a) >= 0
        const r = screenRadius(nd, scale)
        const ax = sx(nd.x) + (right ? r + 8 : -r - 8)
        const ay = sy(nd.y)
        const alpha = nd.id === active || nd.id === hover || inFocus?.has(nd.id) ? 1 : 0.85
        // A merged ref inside a lobe is a landmark, not a home: its label appears with its
        // marker, once the map is close enough to read it.
        if (sat && scale < 1.25 && nd.id !== active && nd.id !== hover) continue
        const extra = (nd.names?.length ?? 1) - 1
        const title = extra > 0 ? `${nd.name} +${extra}` : nd.name ?? ''
        label(truncate(title, 28), ax, ay, {
          hub: !sat, alpha: sat ? alpha * 0.8 : alpha, align: right ? 'left' : 'right',
        })
      }
      // Commit words are the last thing the zoom buys: a merge is worth naming early, an
      // ordinary commit only when the dots have room between them. A people map names nothing on
      // its own: it is a picture of who, and a name over every merge would be the clutter the
      // grouping exists to remove.
      const wantsWords = (nd: MapNode) =>
        nd.id === hover || nd.id === active || near.has(nd.id) ||
        (!!nd.merge && lay.group !== 'author' && scale >= 0.55) || scale >= 1.7
      const cap = scale < 1.45 ? 4 : scale < 1.7 ? 22 : 44
      const talkers = lay.nodes
        .filter(nd => nd.kind === 'commit' && wantsWords(nd))
        .sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0) || a.row - b.row)
        .slice(0, cap)
      for (const nd of talkers) {
        const r = screenRadius(nd, scale)
        const alpha = nd.id === hover || nd.id === active ? 0.95 : 0.62 * fade(nd)
        label(truncate(nd.summary, scale < 0.9 ? 30 : 44), sx(nd.x) + r + 5, sy(nd.y), { hub: false, alpha })
      }
      g.globalAlpha = 1
    }

    const frame = (now: number) => {
      raf = 0
      const s = st.current
      const dt = Math.min(64, Math.max(1, now - last))
      last = now
      let active = false

      if (s.lay && s.heat.alpha > 0) {
        stepMap(s.lay, s.vel, s.heat.alpha)
        if (!cool(s.heat)) s.heat.alpha = 0
        s.dirty = true
        active = true
      }

      if (!s.drag && !speedAtRest(s.speed)) {
        const next = glide(s.view, s.speed, dt)
        s.view = next.view
        s.speed = next.speed
        s.target = { ...s.view }
        s.dirty = true
        active = true
      }

      if (!viewAtRest(s.view, s.target)) {
        s.view = easeView(s.view, s.target, dt)
        s.dirty = true
        active = true
      }

      if (s.dirty) {
        draw()
        s.dirty = false
      }
      // Demand-driven: a map sitting still costs no frames at all, which is the difference
      // between a tab that idles at 0% and one that holds a core warm forever.
      if (active) raf = requestAnimationFrame(frame)
      else running = false
    }

    const kick = () => {
      if (running) return
      running = true
      last = performance.now()
      raf = requestAnimationFrame(frame)
    }
    st.current.kick = kick
    kick()
    return () => {
      cancelAnimationFrame(raf)
      st.current.kick = () => {}
    }
  }, [])

  // ---- interaction ----
  const local = (e: { clientX: number; clientY: number }) => {
    const b = canvas.current!.getBoundingClientRect()
    return { x: e.clientX - b.left, y: e.clientY - b.top }
  }

  const pick = (px: number, py: number): MapNode | null => {
    const s = st.current
    const lay = s.lay
    if (!lay) return null
    const w = toWorld(s.view, px, py)
    let best: MapNode | null = null
    let bestSlack = Infinity
    for (const nd of lay.nodes) {
      // An annotation that is not drawn cannot be clicked, or the map would answer a click on
      // empty space.
      if (nd.ghost && s.view.scale < 1.25) continue
      const r = screenRadius(nd, s.view.scale)
      const dist = Math.hypot(nd.x - w.x, nd.y - w.y) * s.view.scale
      const slack = dist - r
      if (slack <= 7 && slack < bestSlack) { bestSlack = slack; best = nd }
    }
    return best
  }

  const frameNodes = (nodes: MapNode[], pad = 110, max = 1.7) => {
    const s = st.current
    if (!nodes.length) return
    s.touched = true
    s.target = fitView(nodeExtent(nodes), s.size.w, s.size.h, { pad, max })
    s.speed = { x: 0, y: 0 }
    s.dirty = true
    s.kick()
  }

  const openHub = (nd: MapNode) => {
    setFocus(nd.id)
    const s = st.current
    const members = s.lay?.nodes.filter(n => n.owner === nd.id) ?? []
    frameNodes(members.length > 1 ? members : [nd], members.length > 1 ? 110 : 200, 1.7)
  }

  const clearFocus = () => {
    setFocus(null)
    const s = st.current
    if (s.lay) frameNodes(s.lay.nodes, 80, 1.15)
  }

  const flyTo = (nd: MapNode) => {
    const s = st.current
    // A commit and a merged ref are small things: fly close enough to read them. A hub with a
    // lobe is framed by openHub instead.
    const want = nd.kind === 'commit' ? 1.05 : (nd.count ?? 0) > 0 ? 0.9 : 1.6
    s.target = focusOn(nd.x, nd.y, s.size.w, s.size.h, clamp(Math.max(s.view.scale, want), 0.4, 2.2))
    s.speed = { x: 0, y: 0 }
    s.dirty = true
    s.kick()
  }

  const choose = (nd: MapNode | null) => {
    const s = st.current
    if (!nd) { setPicked(null); return }
    setPicked(nd.id)
    s.selected = nd.id
    // Something from another lobe drops the branch lens, otherwise the thing you just chose
    // would be drawn as background. A merged marker follows the lobe of the dot it sits on.
    const owner = nd.ghost
      ? s.lay?.nodes.find(n => n.id === nd.tip)?.owner
      : nd.kind === 'commit' ? nd.owner : nd.id
    if (focus && owner !== focus) setFocus(null)
    s.dirty = true
    s.kick()
    if (nd.kind !== 'commit' && (nd.count ?? 0) > 0) openHub(nd)
  }

  const onDown = (e: React.PointerEvent) => {
    const { x, y } = local(e)
    const s = st.current
    const hit = pick(x, y)
    s.touched = true
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    s.speed = { x: 0, y: 0 }
    s.pan = null
    if (hit && hit.kind === 'commit') {
      s.drag = { kind: 'node', id: hit.id, sx: x, sy: y, moved: 0 }
      reheat(s.heat, 0.45)
      s.dirty = true
    } else {
      s.drag = { kind: 'pan', sx: x, sy: y, moved: 0 }
      s.pan = { x, y, t: performance.now() }
    }
    s.kick()
  }

  const onMove = (e: React.PointerEvent) => {
    const { x, y } = local(e)
    const s = st.current
    const d = s.drag
    if (!d) {
      const hit = pick(x, y)
      const id = hit?.id ?? null
      if (id !== s.hover) {
        s.hover = id
        s.dirty = true
        if (canvas.current) canvas.current.style.cursor = id ? 'pointer' : 'grab'
        s.kick()
      }
      return
    }
    if (d.kind === 'pan') {
      const step = Math.hypot(x - d.sx, y - d.sy)
      d.moved += step
      s.view = panBy(s.view, x - d.sx, y - d.sy)
      s.target = { ...s.view }
      d.sx = x; d.sy = y
      s.speed = panSpeed(s.pan, x, y, performance.now()) as { x: number; y: number }
      s.pan = { x, y, t: performance.now() }
      s.dirty = true
      s.kick()
      return
    }
    const w = toWorld(s.view, x, y)
    const nd = s.lay?.nodes.find(n => n.id === d.id)
    d.moved = Math.max(d.moved, Math.hypot(x - d.sx, y - d.sy))
    if (nd) {
      if (d.moved > 3 && !s.lay!.pinned?.has(nd.id)) {
        if (!s.lay!.pinned) s.lay!.pinned = new Set()
        s.lay!.pinned.add(nd.id)
      }
      nd.x = w.x
      nd.y = w.y
      const idx = s.lay!.nodes.indexOf(nd)
      s.vel.vx[idx] = 0
      s.vel.vy[idx] = 0
    }
    s.dirty = true
    s.kick()
  }

  const onUp = (e: React.PointerEvent) => {
    const { x, y } = local(e)
    const s = st.current
    const d = s.drag
    s.drag = null
    s.pan = null
    ;(e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId)
    if (!d) return
    if (d.kind === 'node') {
      if (d.moved < 4) {
        const nd = s.lay?.nodes.find(n => n.id === d.id) ?? null
        choose(nd)
      } else {
        reheat(s.heat, 0.6)
      }
    } else if (d.moved < 4) {
      // A click on empty space drops the inspector; a click on a hub opens its lobe.
      choose(pick(x, y))
    } else if (!speedAtRest(s.speed)) {
      s.speed = { x: clamp(s.speed.x, -3.2, 3.2), y: clamp(s.speed.y, -3.2, 3.2) }
      s.pan = null
    }
    s.kick()
  }

  const onDouble = (e: React.MouseEvent) => {
    const { x, y } = local(e)
    const hit = pick(x, y)
    if (!hit) return
    if (hit.kind === 'commit') st.current.onOpen(hit.id)
    else if ((hit.count ?? 0) > 0) openHub(hit)
  }

  // A wheel listener has to be native and non-passive: React attaches `onWheel` passively, so
  // `preventDefault` there would be ignored and the pane would scroll instead of zooming.
  useEffect(() => {
    const cv = canvas.current
    if (!cv) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const b = cv.getBoundingClientRect()
      const x = e.clientX - b.left, y = e.clientY - b.top
      const s = st.current
      s.touched = true
      const factor = wheelScale(e.deltaY, e.deltaMode)
      const base = viewAtRest(s.view, s.target) ? s.view : s.target
      s.target = zoomAt(base, x, y, base.scale * factor)
      s.dirty = true
      s.kick()
    }
    cv.addEventListener('wheel', onWheel, { passive: false })
    return () => cv.removeEventListener('wheel', onWheel)
  }, [])

  const zoomBy = (factor: number) => {
    const s = st.current
    s.touched = true
    const base = viewAtRest(s.view, s.target) ? s.view : s.target
    s.target = zoomAt(base, s.size.w / 2, s.size.h / 2, base.scale * factor)
    s.dirty = true
    s.kick()
  }

  const fitAll = () => {
    const s = st.current
    if (!s.lay?.nodes.length) return
    s.touched = true
    s.target = fitView(mapExtent(s.lay), s.size.w, s.size.h, { pad: 80, max: 1.15 })
    s.speed = { x: 0, y: 0 }
    s.dirty = true
    s.kick()
  }

  // `0` fits the map, `/` goes to the finder, Escape backs out one layer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
      if (e.key === '0' && !typing) { fitAll(); e.preventDefault(); return }
      if (e.key === '/' && !typing) { findRef.current?.focus(); e.preventDefault(); return }
      if (e.key === 'Escape') {
        if (typing) { (t as HTMLInputElement).blur(); setQuery('') }
        else if (picked) setPicked(null)
        else if (focus) clearFocus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked, focus])

  const results = useMemo(() => (model ? findInMap(model, query) : []), [model, query])
  const panel = useMemo(() => (model && picked ? model.nodes.find(n => n.id === picked) ?? null : null), [model, picked])
  const focusNode = useMemo(() => (model && focus ? model.nodes.find(n => n.id === focus) ?? null : null), [model, focus])
  const panelRow = panel?.kind === 'commit' ? byId.get(panel.id) ?? null : null

  const pickResult = (nd: MapNode) => {
    choose(nd)
    // A branch with a lobe is framed by openHub; a commit or a merged ref is small and needs to
    // be brought into view itself.
    if (nd.kind === 'commit' || !(nd.count ?? 0)) flyTo(nd)
    setQuery('')
    setCursor(0)
  }

  const visibleCommits = hud.commits < hud.loaded
    ? `Newest ${hud.commits.toLocaleString()} of ${hud.loaded.toLocaleString()} commits`
    : `${hud.commits.toLocaleString()} commit${hud.commits === 1 ? '' : 's'}`

  const hubNote = group === 'author'
    ? `${hud.authors.toLocaleString()} ${hud.authors === 1 ? 'author' : 'authors'}`
    : hud.refs > hud.hubs
      ? `${hud.refs} refs (${hud.refs - hud.hubs} hidden)`
      : hud.merged > 0
        ? `${hud.refs} refs (${hud.merged} merged)`
        : `${hud.refs} ref${hud.refs === 1 ? '' : 's'}`
  const note = busy ? 'Laying out the graph…' : `${visibleCommits} · ${hubNote}`

  return (
    <div className="map-wrap" ref={wrap}>
      <canvas ref={canvas} className="map-canvas" style={{ width: '100%', height: '100%' }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onDoubleClick={onDouble}
        onPointerLeave={() => { st.current.hover = null; st.current.dirty = true; st.current.kick() }}
        onPointerCancel={onUp}
        aria-label={`Graph of ${hud.commits} commits and ${hud.hubs} ${group === 'author' ? 'authors' : 'refs'}`} />

      <div className="map-top">
        <div className="map-crumbs">
          <button className="map-crumb" onClick={clearFocus} disabled={!focus}>
            {group === 'author' ? 'All people' : 'All branches'}
          </button>
          {focus && focusNode && (
            <>
              <span className="map-sep">/</span>
              <span className="map-crumb current">{focusNode.name}</span>
            </>
          )}
          <span className="map-note">{note}</span>
        </div>

        <div className="map-find">
          <input ref={findRef} value={query} spellCheck={false}
            placeholder="Find in graph…"
            onChange={e => { setQuery(e.target.value); setCursor(0) }}
            onKeyDown={e => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setCursor(c => Math.min(results.length - 1, c + 1)) }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor(c => Math.max(0, c - 1)) }
              else if (e.key === 'Enter' && results[cursor]) { e.preventDefault(); pickResult(results[cursor]) }
              else if (e.key === 'Escape') { setQuery(''); e.currentTarget.blur() }
            }} />
          <kbd className="map-kbd">/</kbd>
          {!!query && (
            <div className="map-results" onMouseDown={e => e.preventDefault()}>
              {results.length === 0 && <div className="map-empty">Nothing matches “{query}”.</div>}
              {results.map((nd, i) => (
                <button key={nd.id} className={'map-result' + (i === cursor ? ' on' : '')}
                  onMouseEnter={() => setCursor(i)} onClick={() => pickResult(nd)}>
                  <span className="map-dot" style={{ background: `var(--lane-${nd.lane % 10})` }} />
                  <span className="map-result-main">
                    {nd.kind === 'commit' ? truncate(nd.summary, 54) : nd.name}
                  </span>
                  <span className="map-result-meta">
                    {nd.kind === 'commit'
                      ? `${nd.short} · ${nd.author}`
                      : nd.kind === 'author'
                        ? `${(nd.count ?? 0).toLocaleString()} commit${(nd.count ?? 0) === 1 ? '' : 's'}`
                        : nd.tip ? `tip ${nd.tip.slice(0, 7)}` : nd.kind}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="map-tools">
          <div className="map-seg" role="group" aria-label="Group the map by">
            <button className={group === 'ref' ? 'on' : ''} onClick={() => switchGroup('ref')}
              title="Group history by branch and tag" aria-pressed={group === 'ref'}>Refs</button>
            <button className={group === 'author' ? 'on' : ''} onClick={() => switchGroup('author')}
              title="Group history by who wrote it" aria-pressed={group === 'author'}>People</button>
          </div>
          <button onClick={() => zoomBy(1 / 1.35)} title="Zoom out" aria-label="Zoom out">−</button>
          <button onClick={() => zoomBy(1.35)} title="Zoom in" aria-label="Zoom in">+</button>
          <button onClick={fitAll} title="Fit the whole graph (0)">Fit</button>
        </div>
      </div>

      {panel && (
        <aside className="map-panel">
          <div className="map-panel-top">
            <span className={'map-tag ' + panel.kind}>{panel.kind}</span>
            <button className="map-x" onClick={() => setPicked(null)} title="Close (Esc)" aria-label="Close">×</button>
          </div>
          <h4 className="map-title">{panel.kind === 'commit' ? panel.summary : panel.name}</h4>
          {panelRow ? (
            <>
              <div className="map-meta">
                <code>{panelRow.short}</code> · {panelRow.author} · {ago(panelRow.time)}
              </div>
              {panelRow.refs.length > 0 && (
                <div className="map-refs">
                  {panelRow.refs.map(r => (
                    <span key={r.name} className={'map-ref ' + r.kind} title={r.kind}>{r.name}</span>
                  ))}
                </div>
              )}
              <button className="btn" onClick={() => onOpen(panelRow.id)}>Open in Lanes</button>
              <button className="map-second" onClick={() => flyTo(panel)}>Centre in graph</button>
            </>
          ) : (
            <>
              <div className="map-meta">
                {panel.kind === 'author'
                  ? `${(panel.count ?? 0).toLocaleString()} commit${(panel.count ?? 0) === 1 ? '' : 's'} on this map`
                  : panel.count
                    ? `${panel.count.toLocaleString()} unmerged commit${panel.count === 1 ? '' : 's'} on this map`
                    : 'Already merged: this ref points into another branch’s history'}
              </div>
              {panel.head && <div className="map-meta faint">The branch you are on</div>}
              <div className="map-refs">
                {(panel.kind === 'author'
                  ? panel.names ?? []
                  : panel.names ?? [panel.name ?? '']).map(nm => (
                  <span key={nm} className={'map-ref ' + panel.kind} title={panel.kind}>{nm}</span>
                ))}
                {panel.tip && (
                  <span className="map-ref remote" title="tip commit">tip {panel.tip.slice(0, 7)}</span>
                )}
              </div>
              {!!panel.count && (
                <button className="btn" onClick={() => openHub(panel)}>
                  {panel.kind === 'author' ? 'Show their commits' : 'Show this branch'}
                </button>
              )}
              {panel.tip && <button className="map-second" onClick={() => onOpen(panel.tip!)}>Open tip in Lanes</button>}
            </>
          )}
        </aside>
      )}

      <div className="map-hint">
        drag to pan · wheel to zoom · click a dot to inspect · double-click to open
      </div>
      {busy && size.w > 0 && (
        <div className="map-busy">Mapping {Math.min(limit, hud.loaded || rows.length).toLocaleString()} commits…</div>
      )}
    </div>
  )
}
