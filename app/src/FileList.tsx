import { useState, type ReactNode } from 'react'
import { Icon, type IconName } from './icons'
import { buildTree, type TreeNode } from './sidetree'

export type ListFile = { path: string; status: string }

const KEY = 'githydra.filesview'
export function useFilesView() {
  const [tree, set] = useState(() => { try { return localStorage.getItem(KEY) === 'tree' } catch { return false } })
  const setTree = (t: boolean) => { set(t); try { localStorage.setItem(KEY, t ? 'tree' : 'path') } catch { /* ignore */ } }
  return [tree, setTree] as const
}

export function ViewToggle({ tree, setTree }: { tree: boolean; setTree: (t: boolean) => void }) {
  return <span className="fl-toggle"><button className={tree ? '' : 'on'} onClick={() => setTree(false)}>Path</button><button className={tree ? 'on' : ''} onClick={() => setTree(true)}>Tree</button></span>
}

export const STATUS: Record<string, { icon: IconName; cls: string; word: string }> = {
  A: { icon: 'plus', cls: 'a', word: 'added' }, M: { icon: 'pencil', cls: 'm', word: 'modified' }, D: { icon: 'minus', cls: 'd', word: 'deleted' },
  R: { icon: 'arrow', cls: 'r', word: 'renamed' }, C: { icon: 'plus', cls: 'r', word: 'copied' }, '!': { icon: 'alert', cls: 'd', word: 'conflicted' },
}
const look = (s: string) => STATUS[s] ?? STATUS.M

export function FileList<F extends ListFile>({ files, tree, onOpen, onMenu, trailing }: {
  files: F[]; tree: boolean; onOpen: (f: F) => void; onMenu?: (e: React.MouseEvent, f: F) => void; trailing?: (f: F) => ReactNode
}) {
  const [closed, setClosed] = useState<string[]>([])
  const byPath = new Map(files.map(f => [f.path, f]))
  const row = (f: F, label: ReactNode, depth: number) => (
    <div key={f.path} className="fl-row" style={{ paddingLeft: 8 + depth * 14 }} title={`${f.path} (${look(f.status).word})`} onClick={() => onOpen(f)} onContextMenu={e => onMenu?.(e, f)}>
      <span className={'fl-status ' + look(f.status).cls}><Icon name={look(f.status).icon} size={12} /></span>
      <span className="fl-name">{label}</span>
      {trailing?.(f)}
    </div>
  )
  if (!tree) return <div>{files.map(f => {
    const i = f.path.lastIndexOf('/')
    return row(f, <>{i >= 0 && <span className="fl-dir">{f.path.slice(0, i + 1)}</span>}<b>{f.path.slice(i + 1)}</b></>, 0)
  })}</div>
  const walk = (nodes: TreeNode[], depth: number): ReactNode => nodes.map(n => n.folder
    ? <div key={n.path}>
      <div className="fl-row fl-folder" style={{ paddingLeft: 8 + depth * 14 }} onClick={() => setClosed(c => c.includes(n.path) ? c.filter(x => x !== n.path) : [...c, n.path])}>
        <span className={'sb-chev' + (closed.includes(n.path) ? '' : ' open')}><Icon name="chevron" size={11} /></span><Icon name="folder" /><span className="fl-name">{n.name}</span>
      </div>
      {!closed.includes(n.path) && walk(n.children, depth + 1)}
    </div>
    : row(byPath.get(n.full)!, <b>{n.name}</b>, depth))
  return <div>{walk(buildTree([...byPath.keys()]), 0)}</div>
}
