/** Repository tab order. Pure so the drag rule can be tested without the top bar. */

/**
 * Move the item at `from` so that it ends up at index `to` in the returned list.
 * Same index, or an index outside the list, returns the original array untouched.
 */
export function reorder<T>(list: T[], from: number, to: number): T[] {
  if (from === to) return list
  if (from < 0 || from >= list.length || to < 0 || to >= list.length) return list
  const next = list.slice()
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

/** Which index a drop lands on: the hovered tab, shifted by one when dragging forwards. */
export function dropIndex(from: number, hover: number, after: boolean): number {
  if (from < 0 || hover < 0) return from
  const target = hover + (after ? 1 : 0)
  return target > from ? target - 1 : target
}
