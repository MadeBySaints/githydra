/** Parse a unified diff and build partial patches for hunk / line staging. */
export type Hunk = { header: string; lines: string[] }
export type ParsedDiff = { head: string[]; hunks: Hunk[] }

export function parseDiff(text: string): ParsedDiff {
  const head: string[] = []
  const hunks: Hunk[] = []
  let cur: Hunk | null = null
  for (const l of text.split('\n')) {
    if (l.startsWith('@@')) { cur = { header: l, lines: [] }; hunks.push(cur) }
    else if (cur) cur.lines.push(l)
    else head.push(l)
  }
  for (const h of hunks) while (h.lines.length && h.lines[h.lines.length - 1] === '') h.lines.pop()
  while (head.length && head[head.length - 1] === '') head.pop()
  return { head, hunks }
}

/**
 * Build a patch for one hunk. `selected` = indices into hunk.lines to include (null = whole hunk).
 * Staging (reverse=false): unselected '-' become context, unselected '+' are dropped.
 * Unstaging (reverse=true, applied with --reverse): unselected '+' become context, unselected '-' are dropped.
 * Returns null when no change line is selected. Hunk counts are fixed up by `git apply --recount`.
 */
export function buildPatch(d: ParsedDiff, hunkIdx: number, selected: Set<number> | null, reverse: boolean): string | null {
  const h = d.hunks[hunkIdx]
  const out: string[] = []
  let changed = 0
  h.lines.forEach((l, i) => {
    const t = l[0]
    if (t !== '+' && t !== '-') { out.push(l); return } // context and "\ No newline" markers
    if (selected === null || selected.has(i)) { out.push(l); changed++; return }
    const dropped = reverse ? '-' : '+'
    if (t !== dropped) out.push(' ' + l.slice(1)) // becomes context
  })
  if (!changed) return null
  return [...d.head, h.header, ...out].join('\n') + '\n'
}
