import { useEffect, useState } from 'react'
import type { CommitRow } from './api'
import { initials } from './avatarlogic'
import { branchPath, joinPath, laneColor, laneX, NODE_R } from './graphshape'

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

/** A neon stroke: a wide faint underlay for the glow, then the line itself. */
function Neon({ d, lane, dashed }: { d: string; lane: number; dashed?: boolean }) {
  const stroke = laneColor(lane), dash = dashed ? '4 4' : undefined
  return <>
    <path d={d} fill="none" className="lane-glow" style={{ stroke }} strokeDasharray={dash} />
    <path d={d} fill="none" className="lane-line" style={{ stroke }} strokeDasharray={dash} />
  </>
}

/** One row of the commit graph: pass-through lines, joins from above, lines to parents, and the commit node. */
export function GraphCell({ row, width, height }: { row: CommitRow; width: number; height: number }) {
  const x = laneX(row.lane), mid = height / 2, color = laneColor(row.lane)
  const merge = row.to_parents.length > 1
  const r = Math.min(NODE_R, mid - 3)
  return (
    <svg className="graph-svg" width={width} height={height}>
      {row.refs.length > 0 && <path d={`M-8 ${mid}H${x}`} className="lane-lead" style={{ stroke: color }} />}
      {row.pass.map(l => <Neon key={'p' + l} lane={l} d={`M${laneX(l)} 0V${height}`} />)}
      {row.from_above && <Neon lane={row.lane} d={`M${x} 0V${mid}`} />}
      {row.merge_in.map(l => <Neon key={'m' + l} lane={l} d={joinPath(l, row.lane, height)} />)}
      {row.to_parents.map((l, i) => <Neon key={'t' + i} lane={l} d={l === row.lane ? `M${x} ${mid}V${height}` : branchPath(row.lane, l, height)} />)}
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

/** The dashed node for uncommitted changes. */
export function WipCell({ lane, linked, width, height }: { lane: number; linked: boolean; width: number; height: number }) {
  const x = laneX(lane), mid = height / 2
  return (
    <svg className="graph-svg" width={width} height={height}>
      {linked && <Neon lane={lane} dashed d={`M${x} ${mid}V${height}`} />}
      <circle cx={x} cy={mid} r={Math.min(NODE_R, mid - 3)} className="node-wip" style={{ stroke: laneColor(lane) }} />
    </svg>
  )
}
