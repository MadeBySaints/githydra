/**
 * Geometry and visibility model for the commit graph columns.
 * Pure so it can be tested without a browser: `RepoView` feeds it the measured
 * container width and turns the result into a CSS grid template.
 */

export type GraphField = 'refs' | 'author' | 'stat' | 'sha' | 'when'
export type GraphCols = Record<GraphField, number>
export type GraphFields = Record<GraphField, boolean>

/** Everything the header draws, left to right. `refs` and `graph` are always present. */
export const GRAPH_COL_DEFS: { key: GraphField; label: string; min: number; max: number }[] = [
  { key: 'refs', label: 'Branch / Tag', min: 90, max: 420 },
  { key: 'author', label: 'Author', min: 70, max: 240 },
  { key: 'stat', label: 'Changes', min: 52, max: 160 },
  { key: 'sha', label: 'SHA', min: 46, max: 120 },
  { key: 'when', label: 'When', min: 52, max: 140 },
]

export const DEFAULT_COLS: GraphCols = { refs: 210, author: 140, stat: 88, sha: 62, when: 70 }
export const DEFAULT_FIELDS: GraphFields = { refs: true, author: true, stat: true, sha: true, when: true }

/** Both are always drawn: the message is the reason the list exists and the graph is the product. */
export const ALWAYS_ON: GraphField[] = ['refs']

export const MSG_MIN = 160
export const COL_GAP = 8
export const ROW_PAD = 32 // the row's own left + right padding

/** When the window is too narrow, drop the least useful column first. */
const DROP_ORDER: GraphField[] = ['sha', 'author', 'stat']
const ORDER: GraphField[] = ['refs', 'author', 'stat', 'sha', 'when']

const def = (key: GraphField) => GRAPH_COL_DEFS.find(d => d.key === key)!

export function clampCol(key: GraphField, px: number): number {
  const d = def(key)
  if (!Number.isFinite(px)) return DEFAULT_COLS[key]
  return Math.max(d.min, Math.min(d.max, Math.round(px)))
}

/** Read back saved settings: missing or bad values fall back to the defaults rather than throwing. */
export function sanitizeCols(v: unknown): GraphCols {
  const o = (v ?? {}) as Record<string, unknown>
  const out = { ...DEFAULT_COLS }
  for (const d of GRAPH_COL_DEFS) if (typeof o[d.key] === 'number') out[d.key] = clampCol(d.key, o[d.key] as number)
  return out
}

export function sanitizeFields(v: unknown): GraphFields {
  const o = (v ?? {}) as Record<string, unknown>
  const out = { ...DEFAULT_FIELDS }
  for (const d of GRAPH_COL_DEFS) if (typeof o[d.key] === 'boolean') out[d.key] = o[d.key] as boolean
  for (const k of ALWAYS_ON) out[k] = true
  return out
}

export type GraphLayout = {
  /** Fields to hide, from the user's toggles plus whatever does not fit. */
  hidden: GraphField[]
  /** Value for `grid-template-columns`, shared by the header and every row. */
  template: string
}

/**
 * `graphW` is the lane column width (0 while searching, when no graph is drawn).
 * `width` is the measured width of the graph panel; pass 0 when unknown and nothing is auto-hidden.
 */
export function layoutGraph(cols: GraphCols, fields: GraphFields, graphW: number, width: number): GraphLayout {
  const shown = (k: GraphField) => fields[k] && !ALWAYS_ON.includes(k)
  const hidden = new Set<GraphField>(ORDER.filter(k => !fields[k]))
  const parts = (): string[] => {
    const p = [`${cols.refs}px`]
    if (graphW > 0) p.push(`${Math.round(graphW)}px`)
    p.push(`minmax(${MSG_MIN}px, 1fr)`)
    for (const k of ['author', 'stat', 'sha', 'when'] as GraphField[]) if (!hidden.has(k)) p.push(`${cols[k]}px`)
    return p
  }
  const needed = () => {
    const p = parts()
    let w = (p.length - 1) * COL_GAP + ROW_PAD
    for (const s of p) { const m = /^(\d+)px$/.exec(s); w += m ? +m[1] : MSG_MIN }
    return w
  }
  if (width > 0) {
    for (const k of DROP_ORDER) {
      if (needed() <= width) break
      if (hidden.has(k)) continue
      if (shown(k)) hidden.add(k)
    }
  }
  return { hidden: ORDER.filter(k => hidden.has(k)), template: parts().join(' ') }
}
