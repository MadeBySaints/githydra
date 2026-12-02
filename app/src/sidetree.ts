import type { CommitRow } from './api'

export type TreeNode = { folder: false; name: string; full: string } | { folder: true; name: string; path: string; count: number; children: TreeNode[] }

/** Group slash-separated names into folders: plain entries first, then folders, each alphabetical. */
export function buildTree(names: string[], prefix = ''): TreeNode[] {
  const leaves: TreeNode[] = []
  const folders = new Map<string, string[]>()
  for (const full of names) {
    const rest = full.slice(prefix.length)
    const i = rest.indexOf('/')
    if (i < 0) leaves.push({ folder: false, name: rest, full })
    else {
      const k = rest.slice(0, i)
      folders.set(k, [...(folders.get(k) ?? []), full])
    }
  }
  const by = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)
  return [
    ...leaves.sort(by),
    ...[...folders].map(([name, list]): TreeNode => ({ folder: true, name, path: prefix + name + '/', count: list.length, children: buildTree(list, prefix + name + '/') })).sort(by),
  ]
}

export const filterNames = (names: string[], q: string) => { const n = q.trim().toLowerCase(); return n ? names.filter(x => x.toLowerCase().includes(n)) : names }

/** Which graph lane each ref's tip sits in, so the sidebar can use the same colour. Keys look like `branch:main`. */
export function laneByRef(rows: CommitRow[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const r of rows) for (const x of r.refs) m.set(`${x.kind}:${x.name}`, r.lane)
  return m
}
