import { useState, type ReactNode } from 'react'
import type { FileChange } from './api'
import { commitLabel, joinMessage, splitMessage, SUMMARY_LIMIT } from './commitmsg'
import { FileList, useFilesView, ViewToggle } from './FileList'
import { Icon } from './icons'

type Props = {
  branch: string | null
  staged: FileChange[]; unstaged: FileChange[]; conflicts: FileChange[]; total: number
  msg: string; setMsg: (m: string) => void; amend: boolean; setAmend: (a: boolean) => void
  onCommit: () => void
  onStage: (files: string[]) => void; onUnstage: (files: string[]) => void; onDiscardAll: () => void
  onOpen: (file: string, staged: boolean) => void; onMenu: (e: React.MouseEvent, f: FileChange, staged: boolean) => void
  onConflict: (file: string) => void; onCompose: () => void; onShare: () => void
  /** signing options, message helpers, AI */
  extras?: ReactNode
}

/** The uncommitted-work panel: unstaged and staged files on top, the commit box pinned underneath. */
export function ChangesPanel(p: Props) {
  const [tree, setTree] = useFilesView()
  const [shut, setShut] = useState<Record<string, boolean>>({})
  const { summary, description } = splitMessage(p.msg)
  const state = commitLabel({ amend: p.amend, staged: p.staged.length, unstaged: p.unstaged.length, summary })
  const left = SUMMARY_LIMIT - summary.length
  const submit = (e: React.KeyboardEvent) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && state.ready) p.onCommit() }

  const block = (id: 'unstaged' | 'staged', title: string, files: FileChange[]) => {
    const staged = id === 'staged'
    const list = files.map(f => ({ ...f, status: (staged ? f.staged : f.unstaged) ?? 'M' }))
    const move = (fs: string[]) => (staged ? p.onUnstage : p.onStage)(fs)
    return (
      <div className={'cp-block' + (shut[id] ? ' shut' : '')}>
        <div className="cp-block-head" onClick={() => setShut(s => ({ ...s, [id]: !s[id] }))}>
          <span className={'sb-chev' + (shut[id] ? '' : ' open')}><Icon name="chevron" size={11} /></span><span>{title} ({files.length})</span>
          {files.length > 0 && <button className={'cp-all ' + id} onClick={e => { e.stopPropagation(); move(files.map(f => f.path)) }}>{staged ? 'Unstage all changes' : 'Stage all changes'}</button>}
        </div>
        {!shut[id] && <div className="cp-files">
          {!files.length && <div className="sb-empty">{staged ? 'Nothing staged yet' : 'No unstaged changes'}</div>}
          <FileList files={list} tree={tree} onOpen={f => p.onOpen(f.path, staged)} onMenu={(e, f) => p.onMenu(e, f, staged)}
            trailing={f => <button className={'cp-one ' + id} onClick={e => { e.stopPropagation(); move([f.path]) }}>{staged ? 'Unstage' : 'Stage'}</button>} />
        </div>}
      </div>
    )
  }

  return (
    <div className="cp">
      <div className="cp-top">
        {p.unstaged.length > 0 && <button className="cp-discard" title="Discard all unstaged changes" onClick={p.onDiscardAll}>Discard all</button>}
        <span><b>{p.total}</b> file change{p.total === 1 ? '' : 's'} on <span className="cp-branch">{p.branch ?? 'HEAD'}</span></span>
        <ViewToggle tree={tree} setTree={setTree} />
      </div>
      <div className="cp-lists">
        {p.conflicts.length > 0 && <div className="cp-block conflict-card">
          <div className="cp-block-head"><span>Conflicted files ({p.conflicts.length})</span></div>
          <FileList files={p.conflicts.map(f => ({ ...f, status: '!' }))} tree={false} onOpen={f => p.onConflict(f.path)} trailing={() => <span className="link">Resolve</span>} />
        </div>}
        {block('unstaged', 'Unstaged files', p.unstaged)}
        {block('staged', 'Staged files', p.staged)}
      </div>
      <div className="cp-commit">
        <div className="cp-commit-head"><b>Commit</b><label className="check"><input type="checkbox" checked={p.amend} onChange={e => p.setAmend(e.target.checked)} /> Amend</label></div>
        <div className="cp-summary">
          <input value={summary} placeholder={p.amend ? 'New summary (blank keeps the old message)' : 'Commit summary'} onChange={e => p.setMsg(joinMessage(e.target.value, description))} onKeyDown={submit} />
          <span className={'cp-count' + (left < 0 ? ' over' : '')} title="Characters left in a 72 character summary">{left}</span>
        </div>
        <textarea rows={3} value={description} placeholder="Description" onChange={e => p.setMsg(joinMessage(summary, e.target.value))} onKeyDown={submit} />
        {!p.amend && p.extras}
        <button className="cp-go" disabled={!state.ready} onClick={p.onCommit} title="Ctrl+Enter">{state.label}</button>
        <div className="cp-links">
          {p.total > 1 && !p.conflicts.length && <button className="link" onClick={p.onCompose}>Split into several commits…</button>}
          <button className="link" onClick={p.onShare}>Share as a patch…</button>
        </div>
      </div>
    </div>
  )
}
