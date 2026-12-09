/**
 * How far a branch may travel vertically.
 *
 * A branch that hops one lane can turn inside its own row: 22px sideways over a 20px half-row
 * is a comfortable S. A hop of four lanes is 88px of sideways travel in the same 20px, and no
 * curve can make that look like a branch - it becomes a near-horizontal squiggle.
 *
 * So a wide branch borrows the rows below it: the lane it is heading for is not drawn in those
 * rows, and the curve uses that room instead. Each borrowed row buys two lanes of glide, which
 * is why the reach is `2 * span`. Beyond the reach the branch keeps the old right-angled shape,
 * since stretching the S further would only make it worse.
 *
 * Pure, so the arithmetic can be tested without a browser.
 */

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

export type SpanPlan = {
  /** start row → target lane → the branch that borrows rows below */
  long: Map<number, Map<number, Glide>>
  /** row → glides that started above and cross this row */
  cross: Map<number, Glide[]>
  /** row → lanes whose full-height line must be left out, because a curve is using that space */
  skip: Map<number, Set<number>>
}

/** What one row needs to know to draw its share of the plan. */
export type RowPlan = {
  corners: 'glide' | 'elbow'
  /** branches that start here and borrow rows below: target lane → glide */
  long?: Map<number, Glide>
  /** glides crossing this row from above */
  cross?: Glide[]
  /** lanes whose full-height line must be left out */
  skip?: Set<number>
}

/** Lanes a curve can cross per borrowed row. Two is the point where an S still reads as a curve. */
export const LANES_PER_ROW = 2

/** Does lane `lane` exist at the top edge of this row? */
const carries = (row: SpanRow, lane: number) =>
  row.pass.includes(lane) || row.merge_in.includes(lane) || (row.lane === lane && row.from_above)

/** Is this row genuinely a straight run of `lane`, free to be left out? */
const clearRun = (row: SpanRow, lane: number) =>
  row.pass.includes(lane) && row.lane !== lane && !row.merge_in.includes(lane)

/**
 * Decide, for every branch in `rows`, whether it may borrow rows.
 * `span` is the user setting: 1 (stay in your row), 2 or 3 rows. Reach is always `2 * span`.
 */
export function planBranches(rows: SpanRow[], span: number): SpanPlan {
  const s = Math.max(1, Math.min(3, Math.round(span) || 1))
  const reach = s * LANES_PER_ROW
  const long: SpanPlan['long'] = new Map()
  const cross: SpanPlan['cross'] = new Map()
  const skip: SpanPlan['skip'] = new Map()

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]
    for (const to of row.to_parents) {
      if (to === row.lane) continue
      const d = Math.abs(to - row.lane)
      // One or two lanes always fit in a single row, and past the reach the elbow is better
      // than a stretched S.
      if (d <= LANES_PER_ROW || d > reach) continue
      let k = Math.min(s, Math.ceil(d / LANES_PER_ROW))
      // Borrow a row only while the lane really is a straight run through it and the curve
      // still has something to land on. A lane that ends at a commit in between cannot be
      // skipped, so the branch gives a row back instead.
      while (k > 1) {
        let ok = true
        for (let m = r + 1; m < r + k && ok; m++) ok = !!rows[m] && clearRun(rows[m], to)
        const land = rows[r + k]
        if (ok && land && carries(land, to)) break
        k--
      }
      if (k < 2) continue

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
export function planFor(p: SpanPlan, i: number, corners: RowPlan['corners'] = 'glide'): RowPlan {
  const long = p.long.get(i), cross = p.cross.get(i), skip = p.skip.get(i)
  return long || cross || skip ? { corners, long, cross, skip } : { corners }
}

/** Short label for the setting: what a branch may cover at each span. */
export const spanLabel = (span: number) => {
  const s = Math.max(1, Math.min(3, Math.round(span) || 1))
  return `${s} row${s === 1 ? '' : 's'} · ${s * LANES_PER_ROW} lanes`
}
