import type { CommitRow } from './api'

const COLORS = ['#f2c35b', '#5ee0ff', '#c69bff', '#5be38c', '#ff8fa3', '#ffb53a', '#7aa2ff']
const LANE_W = 14, ROW_H = 40, PAD = 14
export const laneX = (l: number) => PAD + l * LANE_W
const col = (l: number) => COLORS[l % COLORS.length]

export function graphWidth(rows: CommitRow[]): number {
  let m = 0
  for (const r of rows) m = Math.max(m, r.lane, ...r.pass, ...r.merge_in, ...r.to_parents)
  return laneX(m) + PAD
}

/** One row of the commit graph: pass-through lines, merges in from above, the node, and lines to parents below. */
export function GraphCell({ row, width }: { row: CommitRow; width: number }) {
  const x = laneX(row.lane), mid = ROW_H / 2
  return (
    <svg width={width} height={ROW_H} style={{ display: 'block', overflow: 'visible' }}>
      {row.pass.map(l => <line key={'p' + l} x1={laneX(l)} y1={0} x2={laneX(l)} y2={ROW_H} stroke={col(l)} strokeWidth={2} opacity={0.75} />)}
      {row.from_above && <line x1={x} y1={0} x2={x} y2={mid} stroke={col(row.lane)} strokeWidth={2} opacity={0.75} />}
      {row.merge_in.map(l => <path key={'m' + l} d={`M${laneX(l)} 0 C${laneX(l)} ${mid * 0.8} ${x} ${mid * 0.2} ${x} ${mid}`} fill="none" stroke={col(l)} strokeWidth={2} opacity={0.75} />)}
      {row.to_parents.map((l, i) => l === row.lane
        ? <line key={'t' + i} x1={x} y1={mid} x2={x} y2={ROW_H} stroke={col(l)} strokeWidth={2} opacity={0.75} />
        : <path key={'t' + i} d={`M${x} ${mid} C${x} ${mid * 1.6} ${laneX(l)} ${mid * 1.2} ${laneX(l)} ${ROW_H}`} fill="none" stroke={col(l)} strokeWidth={2} opacity={0.75} />)}
      <circle cx={x} cy={mid} r={row.to_parents.length > 1 ? 6 : 5} fill={col(row.lane)} stroke="#0d0b14" strokeWidth={2} />
    </svg>
  )
}
