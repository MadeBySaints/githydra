import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CommitRow } from './api'
import {
  buildMap, mapExtent, simulate, MAP_LIMIT_DEFAULT, type MapLayout, type MapNode,
} from './map'

/** Resolve the theme's lane colours once per draw; canvas cannot read CSS variables itself. */
function lanePalette(): string[] {
  const cs = getComputedStyle(document.documentElement)
  const out: string[] = []
  for (let i = 0; i < 10; i++) out.push(cs.getPropertyValue(`--lane-${i}`).trim() || '#888')
  return out
}

type View = { scale: number; x: number; y: number }
type Drag =
  | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number }
  | { kind: 'node'; id: string; sx: number; sy: number; ox: number; oy: number; moved: number }

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

/**
 * The Map view: commits as a force-directed web you can pan, zoom and drag. Clicking a node
 * opens that commit in Lanes, which is where the detail views live. The heavy simulation runs
 * once per history/limit change after the first paint; after that a frame is just circles and
 * lines, so panning stays smooth.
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
  const [layout, setLayout] = useState<MapLayout | null>(null)
  const [busy, setBusy] = useState(false)
  const [view, setView] = useState<View>({ scale: 1, x: 0, y: 0 })
  const [hover, setHover] = useState<string | null>(null)
  const [offsets, setOffsets] = useState<Map<string, { dx: number; dy: number }>>(new Map())
  const drag = useRef<Drag | null>(null)
  const [tick, setTick] = useState(0)

  // Size follows the pane, so the map fills whatever room the panels leave it.
  useLayoutEffect(() => {
    const el = wrap.current
    if (!el) return
    const fit = () => setSize({ w: Math.max(320, el.clientWidth), h: Math.max(220, el.clientHeight) })
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Lay out after a paint, so switching to Map shows the tab strip immediately instead of
  // freezing on the simulation. A thousand commits is still well under a second.
  useEffect(() => {
    let cancelled = false
    setBusy(true)
    const handle = requestAnimationFrame(() => {
      const lay = simulate(buildMap(rows, limit), { width: 1600, height: 1100 })
      if (cancelled) return
      setLayout(lay)
      setOffsets(new Map())
      setBusy(false)
    })
    return () => { cancelled = true; cancelAnimationFrame(handle) }
  }, [rows, limit])

  // Fit the whole map into the pane whenever a new layout lands.
  useEffect(() => {
    if (!layout || !layout.nodes.length) return
    const e = mapExtent(layout)
    const bw = Math.max(1, e.maxX - e.minX), bh = Math.max(1, e.maxY - e.minY)
    const scale = Math.min(size.w / bw, size.h / bh) * 0.88
    setView({
      scale,
      x: size.w / 2 - ((e.minX + e.maxX) / 2) * scale,
      y: size.h / 2 - ((e.minY + e.maxY) / 2) * scale,
    })
  }, [layout, size])

  const [palette, setPalette] = useState<string[]>(lanePalette)
  useEffect(() => {
    const el = document.documentElement
    const o = new MutationObserver(() => setPalette(lanePalette()))
    o.observe(el, { attributes: true, attributeFilter: ['data-theme', 'style'] })
    return () => o.disconnect()
  }, [])
  const byId = useMemo(() => {
    const m = new Map<string, MapNode>()
    for (const n of layout?.nodes ?? []) m.set(n.id, n)
    return m
  }, [layout])

  /** Layout coordinates of a node, including any drag offset. */
  const at = (n: MapNode) => {
    const o = offsets.get(n.id)
    return { x: n.x + (o?.dx ?? 0), y: n.y + (o?.dy ?? 0) }
  }
  const toScreen = (p: { x: number; y: number }) => ({ x: p.x * view.scale + view.x, y: p.y * view.scale + view.y })

  const radius = (n: number) => {
    const base = clamp(1000 / Math.sqrt(Math.max(1, n)) / 8, 2.6, 8)
    return base * clamp(view.scale + 0.15, 0.7, 1.8)
  }

  const pick = (px: number, py: number): MapNode | null => {
    if (!layout) return null
    const r = radius(layout.nodes.length) + 6
    let best: MapNode | null = null
    let bestD = r * r
    for (const n of layout.nodes) {
      const s = toScreen(at(n))
      const dx = s.x - px, dy = s.y - py
      const d = dx * dx + dy * dy
      if (d < bestD) { bestD = d; best = n }
    }
    return best
  }

  // ---- drawing ----
  useEffect(() => {
    const cv = canvas.current
    if (!cv) return
    const dpr = window.devicePixelRatio || 1
    cv.width = Math.round(size.w * dpr)
    cv.height = Math.round(size.h * dpr)
    const g = cv.getContext('2d')
    if (!g) return
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, size.w, size.h)

    const cs = getComputedStyle(document.documentElement)
    const lineColor = cs.getPropertyValue('--line').trim() || '#333'
    const textColor = cs.getPropertyValue('--text').trim() || '#eee'
    const bg = cs.getPropertyValue('--panel').trim() || '#111'

    if (!layout || !layout.nodes.length) return
    const lane = (n: MapNode) => palette[n.lane % palette.length]

    // Edges first, so nodes sit on top of their own lines.
    g.lineWidth = 1
    for (const e of layout.edges) {
      const a = byId.get(e.a), b = byId.get(e.b)
      if (!a || !b) continue
      const pa = toScreen(at(a)), pb = toScreen(at(b))
      g.strokeStyle = lane(a)
      g.globalAlpha = hover === e.a || hover === e.b ? 0.5 : 0.16
      g.beginPath()
      g.moveTo(pa.x, pa.y)
      g.lineTo(pb.x, pb.y)
      g.stroke()
    }
    g.globalAlpha = 1

    const r = radius(layout.nodes.length)
    for (const n of layout.nodes) {
      const p = toScreen(at(n))
      if (p.x < -20 || p.y < -20 || p.x > size.w + 20 || p.y > size.h + 20) continue
      const c = lane(n)
      const isHover = hover === n.id
      const isSel = selected === n.id
      // halo
      g.globalAlpha = isHover ? 0.4 : 0.18
      g.fillStyle = c
      g.beginPath()
      g.arc(p.x, p.y, r + (isHover ? 5 : 3), 0, Math.PI * 2)
      g.fill()
      // face
      g.globalAlpha = 1
      g.fillStyle = bg
      g.beginPath()
      g.arc(p.x, p.y, r, 0, Math.PI * 2)
      g.fill()
      g.lineWidth = isHover || isSel ? 2.4 : 1.6
      g.strokeStyle = isSel ? (cs.getPropertyValue('--gold').trim() || '#ffd166') : c
      g.stroke()
      if (isHover) {
        g.fillStyle = c
        g.beginPath()
        g.arc(p.x, p.y, Math.max(1.4, r - 3.4), 0, Math.PI * 2)
        g.fill()
      }
    }

    // Hover label: the summary, on a chip that stays inside the pane.
    if (hover) {
      const n = byId.get(hover)
      if (n) {
        const label = n.summary.length > 64 ? n.summary.slice(0, 63) + '…' : n.summary
        g.font = '600 12px ui-sans-serif, system-ui, sans-serif'
        const tw = g.measureText(label).width
        const w = Math.min(size.w - 24, tw + 56)
        const x = 12, y = size.h - 40
        g.fillStyle = lineColor
        g.globalAlpha = 0.9
        g.fillRect(x, y, w, 26)
        g.globalAlpha = 1
        g.fillStyle = textColor
        g.textBaseline = 'middle'
        g.fillText(label, x + 10, y + 13, w - 52)
        g.fillStyle = lane(n)
        g.beginPath()
        g.arc(x + w - 18, y + 13, 4, 0, Math.PI * 2)
        g.fill()
      }
    }
  }, [layout, size, view, hover, selected, offsets, palette, tick, byId])

  // ---- interaction ----
  const local = (e: React.PointerEvent | React.WheelEvent) => {
    const b = canvas.current!.getBoundingClientRect()
    return { x: e.clientX - b.left, y: e.clientY - b.top }
  }

  const onDown = (e: React.PointerEvent) => {
    const { x, y } = local(e)
    const hit = pick(x, y)
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    if (hit) {
      const o = offsets.get(hit.id)
      drag.current = { kind: 'node', id: hit.id, sx: x, sy: y, ox: o?.dx ?? 0, oy: o?.dy ?? 0, moved: 0 }
    } else {
      drag.current = { kind: 'pan', sx: x, sy: y, vx: view.x, vy: view.y }
    }
  }

  const onMove = (e: React.PointerEvent) => {
    const { x, y } = local(e)
    const d = drag.current
    if (!d) {
      const hit = pick(x, y)
      if ((hit?.id ?? null) !== hover) setHover(hit?.id ?? null)
      return
    }
    if (d.kind === 'pan') {
      setView(v => ({ ...v, x: d.vx + (x - d.sx), y: d.vy + (y - d.sy) }))
      return
    }
    d.moved = Math.max(d.moved, Math.hypot(x - d.sx, y - d.sy))
    setOffsets(m => {
      const next = new Map(m)
      next.set(d.id, { dx: d.ox + (x - d.sx) / view.scale, dy: d.oy + (y - d.sy) / view.scale })
      return next
    })
  }

  const onUp = (e: React.PointerEvent) => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.kind === 'node' && d.moved < 4) onOpen(d.id)
    ;(e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId)
  }

  const onWheel = (e: React.WheelEvent) => {
    const { x, y } = local(e)
    const factor = Math.exp(-e.deltaY * 0.0015)
    setView(v => {
      const scale = clamp(v.scale * factor, 0.15, 6)
      const k = scale / v.scale
      return { scale, x: x - (x - v.x) * k, y: y - (y - v.y) * k }
    })
    setTick(t => t + 1)
  }

  const drawn = layout?.nodes.length ?? 0
  const loaded = rows.length
  const note = drawn < loaded
    ? `Newest ${drawn.toLocaleString()} of ${loaded.toLocaleString()} loaded commits`
    : `${drawn.toLocaleString()} commit${drawn === 1 ? '' : 's'}`

  return (
    <div className="map-wrap" ref={wrap}>
      <canvas ref={canvas} className="map-canvas" style={{ width: '100%', height: '100%' }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={() => setHover(null)}
        onWheel={onWheel} aria-label={`Map of ${drawn} commits`} />
      <div className="map-hud">
        <span>{note}</span>
        <span className="faint">drag to pan · wheel to zoom · click a commit to open it in Lanes</span>
      </div>
      {busy && <div className="map-busy">Laying out {Math.min(limit, loaded).toLocaleString()} commits…</div>}
    </div>
  )
}
