/** Geometry for the commit graph: pure, so it can be tested. */
export const LANE_W = 22, PAD = 16, NODE_R = 11, TURN = 9
export const LANE_COLORS = 10
export const laneX = (l: number) => PAD + l * LANE_W
/** Themes define --lane-0 … --lane-9. */
export const laneColor = (l: number) => `var(--lane-${l % LANE_COLORS})`
// The pill connector is a single element in the Branch / Tag cell (.ref-line in index.css),
// coloured by --lead on .commit-row; the graph SVG does not draw any part of it.

const turn = (dx: number, mid: number) => Math.min(TURN, Math.abs(dx), mid)
export { turn }

/** From this node sideways to lane `to`, then down into the next row. */
export function branchPath(from: number, to: number, h: number): string {
  const x = laneX(from), t = laneX(to), mid = h / 2, r = turn(t - x, mid), s = Math.sign(t - x)
  return `M${x} ${mid}H${t - s * r}Q${t} ${mid} ${t} ${mid + r}V${h}`
}

/** From lane `from` in the row above, down and sideways into this node. */
export function joinPath(from: number, to: number, h: number): string {
  const f = laneX(from), x = laneX(to), mid = h / 2, r = turn(x - f, mid), s = Math.sign(x - f)
  return `M${f} 0V${mid - r}Q${f} ${mid} ${f + s * r} ${mid}H${x}`
}
