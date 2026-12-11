import { useEffect, useState } from 'react'
import type { CommitRow } from './api'
import { initials } from './avatarlogic'
import {
  branchPath, glidePoints, glideSlice, glideTight, joinGlidePoints, joinPath, laneColor, laneX, NODE_R, polyline,
} from './graphshape'
import { branchPoints, joinPoints, ribbon } from './glowshape'
import type { Pt } from './graphshape'
import { LANES_PER_ROW, type Glide, type RowPlan } from './graphspan'

const rowHeight = () => (typeof document === 'undefined' ? 40 : parseInt(getComputedStyle(document.documentElement).getPropertyValue('--row-h'), 10) || 40)

/** Row height follows the density setting, which is published as --row-h on the root element. */
export function useRowHeight(): number {
  const [h, setH] = useState(rowHeight)
  useEffect(() => {
    const o = new MutationObserver(() => setH(rowHeight()))
    o.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
    setH(rowHeight())
    return () => o.disconnect()
  }, [])
  return h
}

/** Default half-widths of the three stacked glow ribbons, widest first. Themes override them with
 *  `--glow-w0..2` and set the opacities, so the light can spread further on a light background
 *  without rebuilding the geometry. */
const GLOW_W = [5.4, 3.6, 2.4]

const readGlowWidths = (): number[] => {
  if (typeof document === 'undefined') return GLOW_W
  const cs = getComputedStyle(document.documentElement)
  const w = (name: string, fallback: number) => Number.parseFloat(cs.getPropertyValue(name)) || fallback
  return [w('--glow-w0', GLOW_W[0]), w('--glow-w1', GLOW_W[1]), w('--glow-w2', GLOW_W[2])]
}

/** The ribbon widths are a theme decision (`--glow-w0..2`): on white the light needs to spread
 *  further to read as a glow at all. Re-read when the theme attribute changes, so the overlay
 *  never keeps the previous theme's geometry. */
export function useGlowWidths(): number[] {
  const [w, setW] = useState(readGlowWidths)
  useEffect(() => {
    const o = new MutationObserver(() => setW(p => {
      const n = readGlowWidths()
      return p[0] === n[0] && p[1] === n[1] && p[2] === n[2] ? p : n
    }))
    o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] })
    return () => o.disconnect()
  }, [])
  return w
}

export type Seg = {
  lane: number
  /** The line itself: an exact path, drawn in the row. */
  d: string
  /** The same shape as points, which the glow outline (ribbon) is built around. */
  pts: Pt[]
  /** Narrow into the node at this end, because the lane bends into it here. */
  taperStart?: boolean
  taperEnd?: boolean
}

/**
 * Every lane segment in one row: pass-through lines, joins from above, lines to parents.
 * The glow of all rows is painted in one overlay (see GlowSegs); this is the shared model
 * both the row's lines and that overlay are built from, so the two can never drift apart.
 */
export function rowSegs(row: CommitRow, height: number, plan?: RowPlan): Seg[] {
  const x = laneX(row.lane), mid = height / 2
  const corners = plan?.corners ?? 'glide'
  // Right-angled corners mean the straight lanes are drawn in full: a borrowed-row plan drawn
  // half as a curve and half as an elbow would show the same branch twice.
  const glide = corners !== 'elbow'
  const skip = glide ? plan?.skip : undefined
  const long = glide ? plan?.long : undefined
  const cross = glide ? plan?.cross : undefined
  const seg = (lane: number, d: string, pts: Pt[], taperStart?: boolean, taperEnd?: boolean): Seg =>
    ({ lane, d, pts, taperStart, taperEnd })

  const join = (l: number) => {
    const d = Math.abs(l - row.lane)
    // A join has only half a row to travel in, and no row below to borrow, so a wide one keeps
    // the elbow: squeezing 88px into 20px would flatten it into a smear. "Curve every turn" asks
    // for the flat S anyway, and never for a corner.
    if (corners === 'elbow' || (corners === 'glide' && d > LANES_PER_ROW))
      return seg(l, joinPath(l, row.lane, height), joinPoints(l, row.lane, height), false, true)
    const pts = joinGlidePoints(l, row.lane, height)
    return seg(l, polyline(pts), pts, false, true)
  }

  // A strip of a wide branch that started a row or two above: it is the lane here.
  const across = (g: Glide): Seg[] => {
    const pts = glideSlice(g.from, g.to, height, g.k, g.off)
    return pts.length >= 2 ? [seg(g.to, polyline(pts), pts)] : []
  }

  const branch = (l: number) => {
    const g = long?.get(l)
    // An S inside this row: the one-lane glide, or the whole hop flattened into half a row when
    // "curve every turn" is on and there are no borrowed rows to bend in.
    if (!g && (corners === 'curve' || Math.abs(l - row.lane) <= 1)) {
      const pts = corners === 'curve' ? glideTight(row.lane, l, height) : glidePoints(row.lane, l, height)
      return seg(l, polyline(pts), pts, true, false)
    }
    // No borrowed rows and a curve is not wanted: the lane ends too soon for the bend, so the
    // branch turns inside this row at a right angle.
    if (!g || corners === 'elbow')
      return seg(l, branchPath(row.lane, l, height), branchPoints(row.lane, l, height), true, false)
    const pts = glideSlice(row.lane, l, height, g.k, 0)
    return seg(l, polyline(pts), pts, true, false)
  }

  return [
    ...(cross ?? []).flatMap(across),
    ...row.pass.filter(l => !skip?.has(l)).map(l =>
      seg(l, `M${laneX(l)} 0V${height}`, [{ x: laneX(l), y: 0 }, { x: laneX(l), y: height }])),
    // A lane that continues down into this node: full width all the way, ending under the node.
    ...(row.from_above ? [seg(row.lane, `M${x} 0V${mid}`, [{ x, y: 0 }, { x, y: mid }])] : []),
    ...row.merge_in.map(join),
    ...row.to_parents.map(l => l === row.lane
      ? seg(l, `M${x} ${mid}V${height}`, [{ x, y: mid }, { x, y: height }])
      : branch(l)),
  ]
}

/** The dashed line from the uncommitted-changes node to the first commit. */
export function wipSegs(lane: number, height: number): Seg[] {
  const x = laneX(lane), mid = height / 2
  return [{ lane, d: `M${x} ${mid}V${height}`, pts: [{ x, y: mid }, { x, y: height }] }]
}

/**
 * The glow for a set of segments, moved down by `dy` inside the shared overlay: three nested
 * ribbons, filled and blurred as one group, so a lane keeps one continuous light rather than a
 * bead per node.
 */
export function GlowSegs({ segs, dy, widths = GLOW_W }: { segs: Seg[]; dy: number; widths?: number[] }) {
  return (
    <g transform={`translate(0 ${dy})`}>
      {segs.map((s, i) => (
        <g key={i} className="lane-glow" style={{ color: laneColor(s.lane) }}>
          {widths.map((halfW, j) => (
            <path key={j} className={'glow-' + j} d={ribbon(s.pts, {
              halfW, taperStart: s.taperStart, taperEnd: s.taperEnd,
            })} />
          ))}
        </g>
      ))}
    </g>
  )
}

/**
 * One row of the commit graph: its lines and its commit node. The glow is not here: it is drawn
 * over every visible row at once, because only one continuous path can hold one continuous
 * light. The pill connector is also not drawn here: it is a single element in the Branch / Tag
 * cell (.ref-line), because a CSS background and an SVG stroke never round to the same
 * thickness at fractional DPI and the two halves would meet in a visible step.
 */
export function GraphCell({ row, width, height, plan }: { row: CommitRow; width: number; height: number; plan?: RowPlan }) {
  const x = laneX(row.lane), mid = height / 2, color = laneColor(row.lane)
  const merge = (row.parents?.length ?? row.to_parents.length) > 1
  const r = Math.min(NODE_R, mid - 3)
  return (
    <svg className="graph-svg" width={width} height={height}>
      {rowSegs(row, height, plan).map((s, i) =>
        <path key={i} d={s.d} fill="none" className="lane-line" style={{ stroke: laneColor(s.lane) }} />)}
      {merge
        ? <><circle cx={x} cy={mid} r={9} className="node-halo" style={{ fill: color }} /><circle cx={x} cy={mid} r={5.5} className="node-dot" style={{ fill: color }} /></>
        : <g>
          <circle cx={x} cy={mid} r={r + 3} className="node-halo" style={{ fill: color }} />
          <circle cx={x} cy={mid} r={r} className="node-face" style={{ stroke: color, fill: `color-mix(in srgb, ${color} 28%, var(--bg))` }} />
          <text x={x} y={mid} className="node-text">{initials(row.author)}</text>
          <title>{row.author}</title>
        </g>}
    </svg>
  )
}

/** The dashed node for uncommitted changes. Its glow is in the overlay with everything else. */
export function WipCell({ lane, linked, width, height }: { lane: number; linked: boolean; width: number; height: number }) {
  const x = laneX(lane), mid = height / 2
  return (
    <svg className="graph-svg" width={width} height={height}>
      {linked && <path d={wipSegs(lane, height)[0].d} fill="none" className="lane-line" style={{ stroke: laneColor(lane) }} strokeDasharray="4 4" />}
      <circle cx={x} cy={mid} r={Math.min(NODE_R, mid - 3)} className="node-wip" style={{ stroke: laneColor(lane) }} />
    </svg>
  )
}
