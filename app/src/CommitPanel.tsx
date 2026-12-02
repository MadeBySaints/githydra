import type { ReactNode } from 'react'
import { ago, type CommitDetail } from './api'
import { Avatar } from './Avatar'
import { FileList, STATUS, useFilesView, ViewToggle } from './FileList'
import { Icon } from './icons'
import { useUi } from './ui'

type File = CommitDetail['files'][number]

/** One commit: message, author, parents and the files it touched. */
export function CommitPanel({ detail, color, onParent, onOpen, onMenu, badges, tools }: {
  detail: CommitDetail; color: string
  onParent: (sha: string) => void; onOpen: (file: string) => void; onMenu: (e: React.MouseEvent, f: File) => void
  badges?: ReactNode; tools?: ReactNode
}) {
  const { toast } = useUi()
  const [tree, setTree] = useFilesView()
  const [title, ...rest] = detail.message.split('\n')
  const body = rest.join('\n').trim()
  const counts = Object.entries(detail.files.reduce<Record<string, number>>((m, f) => ({ ...m, [f.status]: (m[f.status] ?? 0) + 1 }), {}))
  const add = detail.files.reduce((n, f) => n + f.additions, 0), del = detail.files.reduce((n, f) => n + f.deletions, 0)
  return (
    <div className="cd" style={{ ['--lc' as string]: color }}>
      <div className="cd-sha">commit <button title="Copy the full SHA" onClick={() => navigator.clipboard.writeText(detail.id).then(() => toast('Copied ' + detail.id.slice(0, 7)))}>{detail.id.slice(0, 10)}</button></div>
      <div className="cd-message"><h3>{title}</h3>{body && <pre>{body}</pre>}</div>
      {badges}
      <div className="cd-author" title={detail.email}>
        <Avatar name={detail.author} />
        <div className="cd-who"><b>{detail.author}</b><span>authored {ago(detail.time)} · {new Date(detail.time * 1000).toLocaleString()}</span></div>
        {detail.parents.length > 0 && <div className="cd-parents">parent{detail.parents.length > 1 ? 's' : ''} {detail.parents.map(p => <code key={p} className="plink" onClick={() => onParent(p)}>{p.slice(0, 7)}</code>)}</div>}
      </div>
      {tools}
      <div className="cd-counts">
        {counts.map(([s, n]) => <span key={s} className={'fl-status ' + (STATUS[s] ?? STATUS.M).cls}><Icon name={(STATUS[s] ?? STATUS.M).icon} size={12} /> {n} {(STATUS[s] ?? STATUS.M).word}</span>)}
        <span className="cd-lines"><i className="p">+{add}</i> <i className="n">−{del}</i></span>
        <ViewToggle tree={tree} setTree={setTree} />
      </div>
      <FileList files={detail.files} tree={tree} onOpen={f => onOpen(f.path)} onMenu={onMenu}
        trailing={f => <span className="stat"><i className="p">+{f.additions}</i> <i className="n">−{f.deletions}</i></span>} />
    </div>
  )
}
