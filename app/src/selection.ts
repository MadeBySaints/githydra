import type { TodoItem } from './api'

/** Next multi-selection after a click. `ids` is the list as shown; `anchor` the previously selected row. */
export function nextPick(ids: string[], picked: string[], anchor: string | null, id: string, ctrl: boolean, shift: boolean): string[] {
  if (shift && anchor) {
    const a = ids.indexOf(anchor), b = ids.indexOf(id)
    if (a >= 0 && b >= 0) return ids.slice(Math.min(a, b), Math.max(a, b) + 1)
  }
  if (ctrl) {
    const base = picked.length ? picked : anchor ? [anchor] : []
    return base.includes(id) ? base.filter(x => x !== id) : [...base, id]
  }
  return []
}

/**
 * Rebase actions that squash the picked commits into the oldest of them. `range` is newest first.
 * Returns null unless the picked commits sit directly next to each other.
 */
export function squashPlan(range: string[], picked: string[]): Record<string, TodoItem['action']> | null {
  const at = picked.map(p => range.indexOf(p)).sort((a, b) => a - b)
  if (at.length < 2 || at[0] < 0 || at[at.length - 1] - at[0] !== at.length - 1) return null
  return Object.fromEntries(at.slice(0, -1).map(i => [range[i], 'squash' as const]))
}
