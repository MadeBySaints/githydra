import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CommitRow } from './api'
import {
  buildMap, cool, makeVel, mapExtent, reheat, spineY, stepMap, MAP_LIMIT_DEFAULT, MAP_SPINE, MAP_SPINE_MAX,
  type MapLayout, type MapNode,
} from './map'
import {
  clamp, easeView, fitRows, fitView, glide, panBy, panSpeed, speedAtRest, toWorld, viewAtRest, visible,
  wheelScale, zoomAt, type View,
} from './mapnav'

/** Theme values the canvas needs, read once per theme change (canvas cannot read CSS variables). */
type Theme = { lanes: string[]; line: string; text: string; face: string; gold: string; dim: number }

function readTheme(): Theme {
  const cs = getComputedStyle(document.documentElement)
  const get = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback
  const lanes: string[] = []
  for (let i = 0; i < 10; i++) lanes.push(get(`--lane-${i}`, '#888'))
  return {
    lanes,
    line: get('--line', '#333'),
    text: get('--text', '#eee'),
    face: get('--bg', '#111'),
    gold: get('--gold', '#ffd166'),
    dim: 0.16,
  }
}

type Drag =
  | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number }
  | { kind: 'node'; id: string; sx: number; sy: number; ox: number; oy: number; moved: number }

/**
 * Radius in screen px. Nearly constant, so a commit looks the same at any zoom, but a little
 * smaller on a big map so a dense neighbourhood still reads as a texture instead of a blob.
 * The map opens at ~0.88, where rows are 21px apart, so the halo must stay under 10px.
 */
const nodeRadius = (count: number) => clamp(4.2 * Math.pow(300 / Math.max(1, count), 0.14), 3.2, 5.2)

/**
 * The Map view: commits laid out on a time spine you can pan, zoom and drag.
 *
 * One requestAnimationFrame loop owns the physics, the view and the drawing. React holds only the
 * HUD text and the busy flag, so a pointer move or a wheel notch never re-renders the tree: the
 * loop just picks up the new target on the next frame and eases toward it.
 */
export function MapView({ rows, limit = MAP_LIMIT_DEFAULT, selected, onOpen }: {
  rows: CommitRow[]
  limit?: number
  selected?: string | null
  onOpen: (id: string) => void
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 900, h: 600 })
  const [hud, setHud] = useState({ drawn: 0, loaded: 0, busy: true })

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
    dirty: true,
    /** Starts the draw loop; swapped for the real one when the loop effect runs. */
    kick: () => {},
  })
  st.current.onOpen = onOpen
  st.current.selected = selected ?? null

  // Size follows the pane.
  useLayoutEffect(() => {
    const el = wrap.current
    if (!el) return
    const fit = () => {
      const w = Math.max(320, el.clientWidth), h = Math.max(220, el.clientHeight)
      st.current.size = { w, h }
      st.current.dirty = true
      st.current.kick()
      setSize({ w, h })
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // A new history (or limit) rebuilds the layout on the seeded start and reheats it, so the
  // settle happens on screen instead of blocking the tab switch.
  useEffect(() => {
    const lay = buildMap(rows, limit)
    const s = st.current
    s.lay = lay
    s.vel = makeVel(lay.nodes.length)
    s.heat.alpha = 1
    s.dirty = true
    setHud({ drawn: lay.nodes.length, loaded: rows.length, busy: lay.nodes.length > 0 })
    if (!lay.nodes.length) return
    // Frame the newest rows before anything moves, so the unfurl happens inside a still picture.
    s.view = fitRows(mapExtent(lay), s.size.w, s.size.h, MAP_SPINE)
    s.target = { ...s.view }
    // A branch starts bunched against the spine and eases out to its column: the map assembles
    // in front of you instead of appearing finished.
    for (const nd of lay.nodes) nd.x *= 0.35
    s.kick()
    const t = setTimeout(() => setHud(h => ({ ...h, busy: false })), 40)
    return () => clearTimeout(t)
  }, [rows, limit])

  // Theme colours are read once per theme change, not on every hover.
  useEffect(() => {
    const read = () => { st.current.theme = readTheme(); st.current.dirty = true; st.current.kick() }
    read()
    const o = new MutationObserver(read)
    o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] })
    return () => o.disconnect()
  }, [])

  // ---- the one loop ----
  useEffect(() => {
    let raf = 0
    let last = performance.now()
    let running = false
    // Dev builds expose the live state so the layout can be measured from the console. Vite drops
    // this branch from a production bundle, and nothing reads it at run time.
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
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)
      if (!lay.nodes.length) return

      const byId = new Map<string, MapNode>()
      for (const n of lay.nodes) byId.set(n.id, n)
      const sx = (x: number) => x * view.scale + view.x
      const sy = (y: number) => y * view.scale + view.y
      const hover = s.hover
      const selected = s.selected
      const lane = (n: MapNode) => theme.lanes[n.lane % theme.lanes.length]
      // Only the hovered node's own links light up; everything else stays quiet so the shape reads.
      const near = new Set<string>()
      if (hover) {
        near.add(hover)
        for (const e of lay.edges) {
          if (e.a === hover) near.add(e.b)
          if (e.b === hover) near.add(e.a)
        }
      }

      // Links fade as the map compresses: at a full fit a 500-commit history is a single line
      // with every one of its links stacked on it, and a fixed alpha there paints a solid bar.
      const pitch = MAP_SPINE * view.scale
      const dim = theme.dim * clamp((pitch - 3) / 10, 0.22, 1)
      g.lineWidth = clamp(pitch / 14, 0.5, 1.6)
      for (const e of lay.edges) {
        const a = byId.get(e.a), b = byId.get(e.b)
        if (!a || !b) continue
        const ax = sx(a.x), ay = sy(a.y), bx = sx(b.x), by = sy(b.y)
        if ((ax < -20 && bx < -20) || (ax > w + 20 && bx > w + 20)) continue
        if ((ay < -20 && by < -20) || (ay > h + 20 && by > h + 20)) continue
        const lit = hover ? (e.a === hover || e.b === hover) : false
        g.strokeStyle = lane(a)
        g.globalAlpha = lit ? 0.55 : dim
        // Leaves and arrives vertically, the same language the Lanes graph uses, so a branch reads
        // as a strand that peels off the spine and rejoins it rather than a stray diagonal.
        const my = (ay + by) / 2
        g.beginPath()
        g.moveTo(ax, ay)
        g.bezierCurveTo(ax, my, bx, my, bx, by)
        g.stroke()
      }
      g.globalAlpha = 1

      // Rows get closer together as the map zooms out. At a full fit of a long history the pitch
      // is ~2px, and halos of a fixed radius would stack into a solid bar, so the node shrinks
      // with the pitch and loses its halo once the rows are tighter than the halo is wide.
      const rowPx = MAP_SPINE * view.scale
      const r = clamp(rowPx * 0.34, 0.7, nodeRadius(lay.nodes.length))
      const halo = rowPx > 9
      for (const n of lay.nodes) {
        if (!visible(view, w, h, n.x, n.y, r + 12)) continue
        const px = sx(n.x), py = sy(n.y)
        const c = lane(n)
        const isHover = hover === n.id
        const isSel = selected === n.id
        const dimmed = hover && !near.has(n.id)
        if (halo) {
          g.globalAlpha = dimmed ? 0.06 : isHover ? 0.42 : 0.2
          g.fillStyle = c
          g.beginPath()
          g.arc(px, py, r + (isHover ? 4.5 : 2.6), 0, Math.PI * 2)
          g.fill()
        }
        g.globalAlpha = dimmed ? 0.35 : 1
        g.fillStyle = halo ? theme.face : c
        g.beginPath()
        g.arc(px, py, r, 0, Math.PI * 2)
        g.fill()
        if (!halo) continue
        g.lineWidth = isHover || isSel ? 2.2 : 1.4
        g.strokeStyle = isSel ? theme.gold : c
        g.stroke()
      }
      g.globalAlpha = 1

      // Hover chip, pinned to the pane so it is readable at any zoom.
      if (hover) {
        const n = byId.get(hover)
        if (n) {
          const label = n.summary.length > 68 ? n.summary.slice(0, 67) + '…' : n.summary
          g.font = '600 12px ui-sans-serif, system-ui, sans-serif'
          const tw = g.measureText(label).width
          const cw = Math.min(w - 24, tw + 54)
          const x = 12, y = h - 44
          g.globalAlpha = 0.92
          g.fillStyle = theme.line
          g.fillRect(x, y, cw, 28)
          g.globalAlpha = 1
          g.fillStyle = theme.text
          g.textBaseline = 'middle'
          g.fillText(label, x + 10, y + 14, cw - 46)
          g.fillStyle = lane(n)
          g.beginPath()
          g.arc(x + cw - 17, y + 14, 4, 0, Math.PI * 2)
          g.fill()
        }
      }
    }

    const frame = (now: number) => {
      raf = 0
      const s = st.current
      const dt = Math.min(64, Math.max(1, now - last))
      last = now
      let active = false

      // Physics: one step per frame while there is heat. This is what lets the map settle in
      // front of you instead of freezing the tab for a few hundred iterations.
      if (s.lay && s.heat.alpha > 0) {
        stepMap(s.lay, s.vel, s.heat.alpha)
        if (!cool(s.heat)) s.heat.alpha = 0
        s.dirty = true
        active = true
      }

      // Pan inertia after a drag is released.
      if (!s.drag && !speedAtRest(s.speed)) {
        const next = glide(s.view, s.speed, dt)
        s.view = next.view
        s.speed = next.speed
        s.target = { ...s.view }
        s.dirty = true
        active = true
      }

      // Eased zoom toward the wheel target.
      if (!viewAtRest(s.view, s.target)) {
        s.view = easeView(s.view, s.target, dt)
        s.dirty = true
        active = true
      }

      if (s.dirty) {
        draw()
        s.dirty = false
      }
      // The loop is demand-driven: it keeps a frame scheduled only while something is actually
      // moving. A map sitting still costs nothing at all, which is the difference between a tab
      // that idles at 0% and one that holds a core warm forever.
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
    const r = nodeRadius(lay.nodes.length) + 7
    const w = toWorld(s.view, px, py)
    let best: MapNode | null = null
    let bestD = (r / s.view.scale) ** 2
    for (const n of lay.nodes) {
      const dx = n.x - w.x, dy = n.y - w.y
      const d = dx * dx + dy * dy
      if (d < bestD) { bestD = d; best = n }
    }
    return best
  }

  const onDown = (e: React.PointerEvent) => {
    const { x, y } = local(e)
    const s = st.current
    const hit = pick(x, y)
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    s.speed = { x: 0, y: 0 }
    s.pan = null
    if (hit) {
      s.drag = { kind: 'node', id: hit.id, sx: x, sy: y, ox: hit.x, oy: hit.y, moved: 0 }
      // Grabbing a node reheats the layout: the links around it move out of the way.
      reheat(s.heat, 0.45)
    } else {
      s.drag = { kind: 'pan', sx: x, sy: y, vx: s.view.x, vy: s.view.y }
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
      // 1:1 with the cursor, and remembered as a speed for the glide after release.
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
      // A node you have taken hold of is yours: pin it on the first real movement, so a click
      // (which only means "open this") leaves the layout free, and a drag says "I put this here"
      // and where you drop it is where it stays until the history is reloaded.
      if (d.moved > 3 && !s.lay!.pinned?.has(nd.id)) {
        if (!s.lay!.pinned) s.lay!.pinned = new Set()
        s.lay!.pinned.add(nd.id)
      }
      nd.x = w.x
      nd.y = w.y
      const idx = s.lay!.nodes.indexOf(nd)
      s.vel.vx[idx] = 0
      s.vel.vy[idx] = 0
      // The spine clamp is the only thing that can still move a pinned node.
      const spine = spineY(nd.row, s.lay!.nodes.length)
      nd.y = clamp(nd.y, spine - MAP_SPINE_MAX, spine + MAP_SPINE_MAX)
    }
    s.dirty = true
    s.kick()
  }

  const onUp = (e: React.PointerEvent) => {
    const s = st.current
    const d = s.drag
    s.drag = null
    s.pan = null
    ;(e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId)
    if (!d) return
    if (d.kind === 'node') {
      if (d.moved < 4) s.onOpen(d.id)
      reheat(s.heat, 0.6)
    } else if (!speedAtRest(s.speed)) {
      // Keep the tail of the throw, then let friction stop it.
      s.speed = { x: clamp(s.speed.x, -3.2, 3.2), y: clamp(s.speed.y, -3.2, 3.2) }
      s.pan = null
    }
    s.kick()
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
      const factor = wheelScale(e.deltaY, e.deltaMode)
      const base = viewAtRest(s.view, s.target) ? s.view : s.target
      s.target = zoomAt(base, x, y, base.scale * factor)
      s.dirty = true
      s.kick()
    }
    cv.addEventListener('wheel', onWheel, { passive: false })
    return () => cv.removeEventListener('wheel', onWheel)
  }, [])

  const fit = () => {
    const s = st.current
    if (!s.lay?.nodes.length) return
    s.target = fitView(mapExtent(s.lay), s.size.w, s.size.h, { pad: 40 })
    s.speed = { x: 0, y: 0 }
    s.dirty = true
    s.kick()
  }

  // `0` fits the map, the same key a drawing app uses to frame everything.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (e.key === '0') { fit(); e.preventDefault() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const note = hud.drawn < hud.loaded
    ? `Newest ${hud.drawn.toLocaleString()} of ${hud.loaded.toLocaleString()} loaded commits`
    : `${hud.drawn.toLocaleString()} commit${hud.drawn === 1 ? '' : 's'}`

  const born = useMemo(() => size.w > 0, [size.w])

  return (
    <div className="map-wrap" ref={wrap}>
      <canvas ref={canvas} className="map-canvas" style={{ width: '100%', height: '100%' }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}
        onPointerLeave={() => { st.current.hover = null; st.current.dirty = true; st.current.kick() }}
        onPointerCancel={onUp} aria-label={`Map of ${hud.drawn} commits`} />
      <div className="map-hud">
        <span>{note}</span>
        <button className="link" onClick={fit} title="Fit the whole map (0)">Fit</button>
        <span className="faint">drag to pan · wheel to zoom · click a commit to open it in Lanes</span>
      </div>
      {hud.busy && born && <div className="map-busy">Laying out {Math.min(limit, hud.loaded).toLocaleString()} commits…</div>}
    </div>
  )
}
