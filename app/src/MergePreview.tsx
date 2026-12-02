import { useEffect, useState } from 'react'
import { vx, type MergePreviewData } from './api_viewx'

/** Dry-run summary shown before a merge or rebase: conflicts (if git can tell), incoming commits and changed files. */
export function MergePreview({ repo, source, target, kind, onConfirm, onClose }: {
  repo: string; source: string; target: string; kind: 'merge' | 'rebase'
  onConfirm: () => void; onClose: () => void
}) {
  const [d, setD] = useState<MergePreviewData | null>(null)
  const [err, setErr] = useState('')
  // merge: bring `source` into `target`. rebase: replay `source` on top of `target`.
  const [ours, theirs] = [target, source]
  useEffect(() => { vx.mergePreview(repo, ours, theirs).then(setD).catch(x => setErr(String(x))) }, [repo, ours, theirs])

  const verb = kind === 'merge' ? 'Merge' : 'Rebase'
  const conflicts = d && d.sim.supported && !d.sim.clean
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal wide" onClick={e => e.stopPropagation()}>
        <h3>{kind === 'merge' ? <>Merge <code>{source}</code> into <code>{target}</code></> : <>Rebase <code>{source}</code> onto <code>{target}</code></>}</h3>
        {err && <div className="vx-note err">{err}</div>}
        {!d && !err && <div className="faint">Simulating…</div>}
        {d && <>
          {d.already_merged && <div className="vx-note">Already up to date: nothing to {kind}.</div>}
          {!d.sim.supported && <div className="vx-note warn">{d.sim.note}</div>}
          {d.sim.supported && d.sim.clean && <div className="vx-note ok">No conflicts expected{d.fast_forward && kind === 'merge' ? ' (fast-forward)' : ''}.</div>}
          {conflicts && <div className="vx-note err"><b>{d.sim.conflicts.length} conflicting file{d.sim.conflicts.length === 1 ? '' : 's'}:</b>
            <ul>{d.sim.conflicts.map(f => <li key={f}><code>{f}</code></li>)}</ul>
            {kind === 'rebase' && <span className="faint">Rebase can stop on different files per commit; this is the result of a plain merge.</span>}</div>}
          <h4>{d.commits.length}{d.commits.length >= 200 ? '+' : ''} incoming commit{d.commits.length === 1 ? '' : 's'}</h4>
          <div className="vx-mp-list">{d.commits.map(c => <div key={c.id}><code>{c.short}</code> {c.summary} <span className="faint">{c.author}</span></div>)}</div>
          <h4>{d.files.length} changed file{d.files.length === 1 ? '' : 's'}</h4>
          <div className="vx-mp-list">{d.files.map(f => <div key={f.path}><span className={'m ' + (f.status === 'A' ? 'a' : f.status === 'D' ? 'd' : 'mod')}>{f.status}</span> {f.path}</div>)}</div>
        </>}
        <div className="row">
          <button className="tab" onClick={onClose}>Cancel</button>
          <button className="btn" style={{ width: 'auto', margin: 0, padding: '6px 16px' }} disabled={!d || d.already_merged} onClick={onConfirm}>{verb}{conflicts ? ' anyway' : ''}</button>
        </div>
      </div>
    </div>
  )
}
