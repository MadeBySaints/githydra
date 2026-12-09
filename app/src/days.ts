/**
 * The Days view: the same commit list, split into day sections.
 *
 * The rows keep their lanes and their glide corners; only a hairline header is inserted where
 * the local date changes. That is deliberately the smallest difference that makes the view
 * useful: you can still read the branching, but a quiet week and a heavy afternoon no longer
 * look the same.
 *
 * Pure, so the grouping and the windowing can be tested without a browser.
 */
import type { CommitRow } from './api'

export type DayEntry = {
  t: 'day'
  /** stable key: the local date as yyyy-mm-dd */
  key: string
  /** commits in this section */
  count: number
  /** "Today", "Yesterday" or "Wed 3 Dec" */
  label: string
}
export type RowEntry = { t: 'row'; key: string; row: CommitRow }
export type Entry = DayEntry | RowEntry

/** Height of a day header, in px. Shared with the virtual list, which must not guess it. */
export const DAY_H = 26

const pad = (n: number) => (n < 10 ? '0' + n : String(n))
/** Local calendar day, because a commit at 23:50 belongs to the day you remember it by. */
export const dayKey = (t: number) => {
  const d = new Date(t * 1000)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Today" and "Yesterday" are what you actually look for; older days get a weekday and date. */
export function dayLabel(t: number, now = Date.now()): string {
  const d = new Date(t * 1000), n = new Date(now)
  const today = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime()
  const that = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((today - that) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  const md = `${WEEKDAY[d.getDay()]} ${d.getDate()} ${MONTH[d.getMonth()]}`
  return d.getFullYear() === n.getFullYear() ? md : `${md} ${d.getFullYear()}`
}

/** Insert one header before the first commit of each local day. */
export function daySections(rows: CommitRow[], now = Date.now()): Entry[] {
  const out: Entry[] = []
  let last = ''
  let head: DayEntry | null = null
  for (const row of rows) {
    const k = dayKey(row.time)
    if (k !== last) {
      last = k
      head = { t: 'day', key: 'd' + k, count: 0, label: dayLabel(row.time, now) }
      out.push(head)
    }
    head!.count++
    out.push({ t: 'row', key: row.id, row })
  }
  return out
}

/** Offsets of each entry's top edge, plus the total height. Entry `i` sits at `offsets[i]`. */
export function entryOffsets(entries: Entry[], rowH: number, dayH = DAY_H): { off: number[]; total: number } {
  const off = new Array<number>(entries.length + 1)
  off[0] = 0
  for (let i = 0; i < entries.length; i++) off[i + 1] = off[i] + (entries[i].t === 'day' ? dayH : rowH)
  return { off, total: off[entries.length] }
}

/** Last index whose top edge is at or above `y` (0 when `y` is before the first entry). */
function seek(off: number[], y: number): number {
  let lo = 0, hi = off.length - 2
  if (hi < 0) return 0
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (off[mid] <= y) lo = mid
    else hi = mid - 1
  }
  return lo
}

export type EntryWin = { start: number; end: number; padTop: number; padBottom: number }

/**
 * Window over entries of mixed height. `end` is exclusive. Same contract as `windowRange`,
 * which only handles a single row height.
 */
export function windowEntries(off: number[], scrollTop: number, viewportH: number, overscan = 6): EntryWin {
  const total = off.length - 1
  if (total <= 0) return { start: 0, end: 0, padTop: 0, padBottom: 0 }
  const last = Math.max(0, scrollTop) + Math.max(0, viewportH)
  const start = Math.max(0, seek(off, Math.max(0, scrollTop)) - overscan)
  const end = Math.min(total, seek(off, last) + 1 + overscan)
  return { start, end: Math.max(start, end), padTop: off[start], padBottom: off[total] - off[end] }
}
