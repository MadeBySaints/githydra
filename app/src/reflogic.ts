import type { RefLabel } from './api'

export type RefGroup = {
  name: string
  tag: boolean
  head: boolean
  local: RefLabel | null
  /** remotes that have this branch at the same commit */
  remotes: RefLabel[]
}

/** Combine a local branch and its same-named remote copies on one commit into a single label. */
export function groupRefs(refs: RefLabel[]): RefGroup[] {
  const out: RefGroup[] = []
  const branches = new Map<string, RefGroup>()
  const make = (name: string, tag: boolean): RefGroup => { const g = { name, tag, head: false, local: null, remotes: [] as RefLabel[] }; out.push(g); return g }
  for (const r of refs.filter(r => r.kind === 'branch')) { const g = make(r.name, false); g.local = r; g.head = r.head; branches.set(r.name, g) }
  for (const r of refs.filter(r => r.kind === 'remote')) {
    const short = r.name.slice(r.name.indexOf('/') + 1)
    const mine = branches.get(short)
    if (mine) mine.remotes.push(r)
    else make(r.name, false).remotes.push(r)
  }
  for (const r of refs.filter(r => r.kind === 'tag')) make(r.name, true)
  const rank = (g: RefGroup) => g.head ? 0 : g.local ? 1 : g.tag ? 3 : 2
  return out.sort((a, b) => rank(a) - rank(b))
}

export const refTitle = (g: RefGroup) => g.tag ? `Tag ${g.name}` : [g.local ? `Local branch ${g.local.name}${g.head ? ' (checked out)' : ''}` : '', ...g.remotes.map(r => `Remote ${r.name}`)].filter(Boolean).join('\n')
