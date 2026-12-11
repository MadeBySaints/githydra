/**
 * How far down a branch has to travel to change lanes.
 *
 * Every lane change keeps one angle: two lanes of sideways travel per row down. A one-lane hop
 * fits inside its own row; a wider branch borrows the rows below it, and the lane it is heading
 * for is left out of those rows because the curve is drawing it. So a nine-lane merge takes five
 * rows and arrives as a long diagonal at the same angle as a one-lane hop, instead of squashing
 * into a near-horizontal squiggle across a single row.
 *
 * The rows are only borrowed while the target lane really is an unbroken run through them and
 * still exists at the row the curve lands on. When it is not, there is nowhere to go sideways:
 * the branch keeps the right-angled shape inside its own row, which is the honest picture of a
 * lane that ends immediately.
 *
 * Pure, so the arithmetic can be tested without a browser.
 */
import { glideRows } from './graphshape'

export { LANES_PER_ROW } from './graphshape'

export type SpanRow = {
  lane: number
  /** lanes carried straight through this row */
  pass: number[]
  /** lanes that end at this row's commit */
  merge_in: number[]
  /** true when this row's lane arrives from above */
  from_above: boolean
  /** lanes this commit's parents continue in, in the row below */
  to_parents: number[]
}

/** Where a row sits in a drawn branch. */
export type Glide = {
  /** lane the branch leaves */
  from: number
  /** lane it lands in */
  to: number
  /** rows the curve occupies */
  k: number
  /** which row of the curve this is, 0-based from the row it starts in */
  off: number
}

type SpanPlan = {
  /** start row → target lane → the branch that borrows rows below */
  long: Map<number, Map<number, Glide>>
  /** row → glides that started above and cross this row */
  cross: Map<number, Glide[]>
  /** row → lanes whose full-height line must be left out, because a curve is using that space */
  skip: Map<number, Set<number>>
}

/** What one row needs to know to draw its share of the plan. */
export type RowPlan = {
  corners: Corners
  /** branches that start here and borrow rows below: target lane → glide */
  long?: Map<number, Glide>
  /** glides crossing this row from above */
  cross?: Glide[]
  /** lanes whose full-height line must be left out */
  skip?: Set<number>
}

/**
 * How a lane change is drawn.
 * - `glide`: one angle for every turn, borrowing rows below.
 * - `curve`: every turn is an S inside its own row, no right angles anywhere, no rows borrowed.
 * - `elbow`: the old right angles (the People view).
 */
export type Corners = 'glide' | 'curve' | 'elbow'

/** Does lane `lane` exist at the top edge of this row? */
const carries = (row: SpanRow, lane: number) =>
  row.pass.includes(lane) || row.merge_in.includes(lane) || (row.lane === lane && row.from_above)

/** Is this row genuinely a straight run of `lane`, free to be left out? */
const clearRun = (row: SpanRow, lane: number) =>
  row.pass.includes(lane) && row.lane !== lane && !row.merge_in.includes(lane)

/**
 * Decide, for every branch in `rows`, how many rows it borrows for its one angle.
 *
 * The row count comes from the hop width, so the curve is never stretched to fit a row: a branch
 * either gets the room its angle needs, or it keeps the in-row elbow when the target lane is not
 * clear all the way down.
 *
 * `borrow: false` is the "curve every turn" setting: no row is taken from anyone, every lane is
 * drawn in every row, and each turn is squeezed into its own row as a flat S instead.
 */
export function planBranches(rows: SpanRow[], borrow = true): SpanPlan {
  const long: SpanPlan['long'] = new Map()
  const cross: SpanPlan['cross'] = new Map()
  const skip: SpanPlan['skip'] = new Map()
  if (!borrow) return { long, cross, skip }

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]
    for (const to of row.to_parents) {
      if (to === row.lane) continue
      // One lane fits its own row: it needs no plan, GraphCell bends it with the same angle.
      const k = glideRows(to - row.lane)
      if (k < 2) continue
      // Borrow a row only while the lane really is a straight run through it and the curve
      // still has something to land on. A lane that ends at a commit in between cannot be
      // skipped, so there is no room for the bend and the branch keeps its elbow.
      let ok = true
      for (let m = r + 1; m < r + k && ok; m++) ok = !!rows[m] && clearRun(rows[m], to)
      const land = rows[r + k]
      if (!ok || !land || !carries(land, to)) continue

      const m = long.get(r) ?? new Map<number, Glide>()
      m.set(to, { from: row.lane, to, k, off: 0 })
      long.set(r, m)
      for (let j = r + 1; j < r + k; j++) {
        const list = cross.get(j) ?? []
        list.push({ from: row.lane, to, k, off: j - r })
        cross.set(j, list)
        const set = skip.get(j) ?? new Set<number>()
        set.add(to)
        skip.set(j, set)
      }
    }
  }
  return { long, cross, skip }
}

/** The plan for one row, with the corner style the view wants. */
export function planFor(p: SpanPlan, i: number, corners: Corners = 'glide'): RowPlan {
  const long = p.long.get(i), cross = p.cross.get(i), skip = p.skip.get(i)
  return long || cross || skip ? { corners, long, cross, skip } : { corners }
}

