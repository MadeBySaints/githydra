/** Pure helpers for the graph and diff views (kept free of React so they can be unit tested). */

// ---- windowing ----
export type Win = { start: number; end: number; padTop: number; padBottom: number }

/**
 * Scrollport top inside a list, in list pixels.
 *
 * Both rect tops are viewport-relative, so their difference is already scroll-adjusted:
 * scrolling moves the list up by exactly that much. Adding `scrollTop` as well counts the
 * scroll twice and pushes the window ahead of the viewport, which shows as blank rows once you
 * scroll down.
 */
export const listScrollTop = (containerTop: number, listTop: number) => containerTop - listTop
/** Which rows to render for a fixed row height. `end` is exclusive. */
export function windowRange(scrollTop: number, viewportH: number, rowH: number, total: number, overscan = 10): Win {
  if (total <= 0 || rowH <= 0) return { start: 0, end: 0, padTop: 0, padBottom: 0 }
  const first = Math.floor(Math.max(0, scrollTop) / rowH)
  const visible = Math.ceil(Math.max(0, viewportH) / rowH) + 1
  const start = Math.min(total, Math.max(0, first - overscan))
  const end = Math.min(total, first + visible + overscan)
  return { start, end: Math.max(start, end), padTop: start * rowH, padBottom: (total - Math.max(start, end)) * rowH }
}

// ---- word diff ----
export type Seg = { text: string; changed: boolean }
const TOKEN = /\s+|[A-Za-z0-9_]+|[^\sA-Za-z0-9_]/g

export function tokenize(s: string): string[] { return s.match(TOKEN) ?? [] }

/** Intra-line diff: marks the tokens that differ between two versions of a line. */
export function wordDiff(a: string, b: string): { a: Seg[]; b: Seg[] } {
  const ta = tokenize(a), tb = tokenize(b)
  if (ta.length * tb.length > 40000) return { a: [{ text: a, changed: a !== b }], b: [{ text: b, changed: a !== b }] }
  const n = ta.length, m = tb.length
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    L[i][j] = ta[i] === tb[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
  const sa: boolean[] = new Array(n).fill(true), sb: boolean[] = new Array(m).fill(true)
  let i = 0, j = 0
  while (i < n && j < m) {
    if (ta[i] === tb[j]) { sa[i] = false; sb[j] = false; i++; j++ }
    else if (L[i + 1][j] >= L[i][j + 1]) i++
    else j++
  }
  return { a: merge(ta, sa), b: merge(tb, sb) }
}
function merge(tokens: string[], changed: boolean[]): Seg[] {
  const out: Seg[] = []
  tokens.forEach((t, k) => {
    const last = out[out.length - 1]
    if (last && last.changed === changed[k]) last.text += t
    else out.push({ text: t, changed: changed[k] })
  })
  return out
}

// ---- side by side ----
export type Cell = { idx: number; no: number; text: string; t: '+' | '-' | ' ' }
export type SbsRow = { left: Cell | null; right: Cell | null }

export function hunkStarts(header: string): [number, number] {
  const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(header)
  return m ? [Number(m[1]), Number(m[2])] : [1, 1]
}

/** Pair a hunk's lines into left (old) / right (new) rows; runs of deletions line up with the additions that follow. */
export function pairSideBySide(header: string, lines: string[]): SbsRow[] {
  let [o, n] = hunkStarts(header)
  const rows: SbsRow[] = []
  let dels: Cell[] = [], adds: Cell[] = []
  const flush = () => {
    const k = Math.max(dels.length, adds.length)
    for (let x = 0; x < k; x++) rows.push({ left: dels[x] ?? null, right: adds[x] ?? null })
    dels = []; adds = []
  }
  lines.forEach((l, idx) => {
    const t = l[0]
    if (t === '-') dels.push({ idx, no: o++, text: l.slice(1), t: '-' })
    else if (t === '+') adds.push({ idx, no: n++, text: l.slice(1), t: '+' })
    else if (t === '\\') { /* "\ No newline at end of file" */ }
    else { flush(); rows.push({ left: { idx, no: o++, text: l.slice(1), t: ' ' }, right: { idx, no: n++, text: l.slice(1), t: ' ' } }) }
  })
  flush()
  return rows
}

// ---- misc ----
export const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i
export const isImagePath = (p: string) => IMAGE_EXT.test(p)

/** Split "origin/main" into remote + branch. */
export function splitRemoteRef(r: string): { remote: string; branch: string } | null {
  const i = r.indexOf('/')
  return i > 0 ? { remote: r.slice(0, i), branch: r.slice(i + 1) } : null
}

/** Word-level segments for each changed line that has a counterpart (deleted run paired with the added run that follows). Keyed by line index. */
export function intraLine(lines: string[]): Map<number, Seg[]> {
  const out = new Map<number, Seg[]>()
  let i = 0
  while (i < lines.length) {
    if (lines[i]?.[0] !== '-') { i++; continue }
    const ds: number[] = [], ad: number[] = []
    while (i < lines.length && lines[i]?.[0] === '-') ds.push(i++)
    while (i < lines.length && lines[i]?.[0] === '+') ad.push(i++)
    for (let k = 0; k < Math.min(ds.length, ad.length); k++) {
      const w = wordDiff(lines[ds[k]].slice(1), lines[ad[k]].slice(1))
      out.set(ds[k], w.a); out.set(ad[k], w.b)
    }
  }
  return out
}
