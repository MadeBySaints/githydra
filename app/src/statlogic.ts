/** Widths (in px) of the added / removed parts of the change bar. Log scale, so huge commits do not flatten the rest. */
export function statBar(additions: number, deletions: number, width = 54): [number, number] {
  const total = additions + deletions
  if (!total) return [0, 0]
  const len = Math.max(4, Math.min(1, Math.log10(total + 1) / 3) * width)
  let add = Math.round((additions / total) * len)
  if (additions && add < 2) add = 2
  let del = Math.round(len) - add
  if (deletions && del < 2) del = 2
  return [add, Math.max(0, del)]
}
