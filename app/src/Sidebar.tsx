import { useMemo, useState, type ReactNode } from 'react'
import type { CommitRow, RepoInfo, Submodule, Worktree } from './api'
import type { Remote } from './api_remotes'
import { dragProps, dropProps, VisToggle, type DragPayload, type DropTarget, type GraphView } from './Graph'
import { laneColor } from './graphshape'
import { Icon, type IconName } from './icons'
import { buildTree, filterNames, laneByRef, type TreeNode } from './sidetree'

export type RefKind = 'branch' | 'remote' | 'tag'
type Props = {
  info: RepoInfo | null; rows: CommitRow[]; remoteList: Remote[]; subs: Submodule[]; trees: Worktree[]; gv: GraphView; fetchError: string
  onReveal: (kind: RefKind, name: string) => void
  onCheckout: (name: string) => void
  onDrop: (p: DragPayload, t: DropTarget, e: React.DragEvent) => void
  branchMenu: (e: React.MouseEvent, name: string, current: boolean, remote?: boolean) => void
  tagMenu: (e: React.MouseEvent, name: string) => void
  stashMenu: (e: React.MouseEvent, index: number) => void
  worktreeMenu: (e: React.MouseEvent, dir: string) => void
  subMenu: (e: React.MouseEvent, dir: string) => void
  onRemotes: () => void
  onUpdateSubmodules: () => void
  onAddSubmodule: () => void
  onSyncSubmodules: () => void
  children?: ReactNode
}

const KEY = 'githydra.side'
const loadClosed = (): string[] => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v : [] } catch { return [] } }

/** Branches, remotes, tags and friends: filterable, grouped into folders, coloured like the graph. */
export function Sidebar(p: Props) {
  const [filter, setFilter] = useState('')
  const [closed, setClosed] = useState<string[]>(loadClosed)
  const q = filter.trim()
  const flip = (id: string) => setClosed(c => { const n = c.includes(id) ? c.filter(x => x !== id) : [...c, id]; try { localStorage.setItem(KEY, JSON.stringify(n)) } catch { /* ignore */ } return n })
  const isOpen = (id: string) => !!q || !closed.includes(id)
  const lanes = useMemo(() => laneByRef(p.rows), [p.rows])
  const info = p.info
  const local = filterNames(info?.local.map(b => b.name) ?? [], q)
  const remotes = filterNames(info?.remotes ?? [], q)
  const tags = filterNames(info?.tags ?? [], q)
  const allKeys = [...(info?.local ?? []).map(b => `branch:${b.name}`), ...(info?.remotes ?? []).map(r => `remote:${r}`), ...(info?.tags ?? []).map(t => `tag:${t}`)]

  const leaf = (kind: RefKind, full: string, label: string, depth: number) => {
    const key = `${kind}:${full}`
    const b = kind === 'branch' ? info?.local.find(x => x.name === full) : undefined
    const l = lanes.get(key)
    const hidden = p.gv.isHidden(key)
    return (
      <div key={key} className={'sb-row sb-leaf' + (b?.current ? ' current' : '') + (hidden ? ' hidden-ref' : '')}
        style={{ paddingLeft: 10 + depth * 14, ['--lc' as string]: l === undefined ? 'var(--faint)' : laneColor(l) }}
        title={`${full}\nClick: show in graph · double-click: check out · right-click: more`}
        onClick={() => p.onReveal(kind, full)} onDoubleClick={() => !b?.current && p.onCheckout(full)}
        onContextMenu={e => kind === 'tag' ? p.tagMenu(e, full) : p.branchMenu(e, full, !!b?.current, kind === 'remote')}
        {...(kind === 'tag' ? {} : { ...dragProps({ type: 'branch', name: full, remote: kind === 'remote' }), ...dropProps({ name: full, remote: kind === 'remote' }, p.onDrop) })}>
        <span className="sb-ico"><Icon name={b?.current ? 'check' : kind === 'tag' ? 'tag' : 'branch'} /></span>
        <span className="sb-name">{label}</span>
        {p.gv.pinned === key && <span title="Pinned to the left lane">📌</span>}
        {b && b.ahead > 0 && <span className="sb-chip" title={`${b.ahead} commit(s) to push`}>↑{b.ahead}</span>}
        {b && b.behind > 0 && <span className="sb-chip behind" title={`${b.behind} commit(s) to pull`}>↓{b.behind}</span>}
        <VisToggle hidden={hidden} onToggle={() => p.gv.toggle(key)} onSolo={() => p.gv.solo(key, allKeys)} />
      </div>
    )
  }
  const tree = (kind: RefKind, nodes: TreeNode[], depth: number, scope: string): ReactNode => nodes.map(n => {
    if (!n.folder) return leaf(kind, n.full, n.name, depth)
    const id = `${scope}/${n.path}`
    return (
      <div key={id}>
        <div className="sb-row sb-folder" style={{ paddingLeft: 10 + depth * 14 }} onClick={() => flip(id)}>
          <span className={'sb-chev' + (isOpen(id) ? ' open' : '')}><Icon name="chevron" size={11} /></span><Icon name="folder" /><span className="sb-name">{n.name}</span><span className="sb-count">{n.count}</span>
        </div>
        {isOpen(id) && tree(kind, n.children, depth + 1, scope)}
      </div>
    )
  })
  const section = (id: string, title: string, icon: IconName, count: number, body: ReactNode, action?: ReactNode) => (q && !count ? null : (
    <div className="sb-section">
      <div className="sb-head" onClick={() => flip(id)}>
        <span className={'sb-chev' + (isOpen(id) ? ' open' : '')}><Icon name="chevron" size={11} /></span><Icon name={icon} /><span>{title}</span>{action}<span className="sb-count">{count}</span>
      </div>
      {isOpen(id) && <div>{body}</div>}
    </div>
  ))
  const act = (label: string, run: () => void, title: string) => <button className="link" title={title} onClick={e => { e.stopPropagation(); run() }}>{label}</button>

  // one group per configured remote; remote names may themselves contain slashes
  const names = [...p.remoteList.map(r => r.name)].sort((a, b) => b.length - a.length)
  const groups = new Map<string, string[]>()
  for (const r of remotes) { const g = names.find(n => r.startsWith(n + '/')) ?? r.split('/')[0]; groups.set(g, [...(groups.get(g) ?? []), r]) }
  const stashes = (info?.stashes ?? []).map((s, i) => ({ s, i })).filter(x => filterNames([x.s], q).length)
  const subs = p.subs.filter(s => filterNames([s.path], q).length)
  const trees = p.trees.length > 1 ? p.trees.filter(w => filterNames([w.branch || w.path], q).length) : []

  return (
    <aside className="side" aria-label="Branches, remotes and tags">
      <div className="sb-filter"><input value={filter} placeholder="Filter branches, tags, stashes" aria-label="Filter branches, tags and stashes" onChange={e => setFilter(e.target.value)} onKeyDown={e => e.key === 'Escape' && setFilter('')} /></div>
      {section('local', 'Local', 'laptop', local.length, tree('branch', buildTree(local), 1, 'local'))}
      {section('remote', 'Remote', 'cloud', remotes.length,
        <>
          {[...groups].map(([g, list]) => {
            const id = `remote:${g}`
            return (
              <div key={g}>
                <div className="sb-row sb-folder" style={{ paddingLeft: 24 }} onClick={() => flip(id)}><span className={'sb-chev' + (isOpen(id) ? ' open' : '')}><Icon name="chevron" size={11} /></span><Icon name="cloud" /><span className="sb-name">{g}</span><span className="sb-count">{list.length}</span></div>
                {isOpen(id) && tree('remote', buildTree(list, g + '/'), 2, id)}
              </div>
            )
          })}
          {!remotes.length && <div className="sb-empty">No remote branches</div>}
        </>,
        <>{p.fetchError && <span className="fetch-warn" title={'Auto-fetch failed:\n' + p.fetchError}>⚠</span>}{act('Manage', p.onRemotes, 'Add, rename, edit or remove remotes')}</>)}
      {section('tags', 'Tags', 'tag', tags.length, tree('tag', buildTree(tags), 1, 'tags'))}
      {section('stashes', 'Stashes', 'stash', stashes.length, stashes.map(({ s, i }) => (
        <div key={i} className="sb-row sb-leaf" style={{ paddingLeft: 24 }} title={s + '\nRight-click to apply, pop or drop'} onContextMenu={e => p.stashMenu(e, i)}><span className="sb-ico"><Icon name="stash" /></span><span className="sb-name">{s}</span></div>
      )))}
      {p.subs.length > 0 && section('subs', 'Submodules', 'box', subs.length, subs.map(s => (
        <div key={s.name} className="sb-row sb-leaf" style={{ paddingLeft: 24 }} title={s.url + '\nRight-click to sync or remove'} onContextMenu={e => p.subMenu(e, s.path)}><span className="sb-ico"><Icon name="box" /></span><span className="sb-name">{s.path}</span></div>
      )), <>{act('Add', p.onAddSubmodule, 'Add a submodule')}{act('Update', p.onUpdateSubmodules, 'git submodule update --init --recursive')}{act('Sync', p.onSyncSubmodules, 'git submodule sync --recursive')}</>)}
      {p.trees.length > 1 && section('trees', 'Worktrees', 'folder', trees.length, trees.map(w => (
        <div key={w.path} className="sb-row sb-leaf" style={{ paddingLeft: 24 }} title={w.path} onContextMenu={e => w.path !== p.trees[0].path && p.worktreeMenu(e, w.path)}><span className="sb-ico"><Icon name="folder" /></span><span className="sb-name">{w.branch || w.path}</span></div>
      )))}
      {p.children}
    </aside>
  )
}
