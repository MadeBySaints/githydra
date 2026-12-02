import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from './api'
import { hx } from './api_hosting'
import { tk, type TIssue, type TrackerCfg } from './api_trackers'
import { activeCfgs, branchName, extractKeys, loadTrackers } from './trackerlogic'
import { Modal, useUi } from './ui'

const NAMES = { jira: 'Jira', linear: 'Linear' }

function useActive(): TrackerCfg[] {
  const [v, setV] = useState(() => activeCfgs(loadTrackers()))
  useEffect(() => {
    const f = () => setV(activeCfgs(loadTrackers()))
    window.addEventListener('githydra-trackers', f)
    return () => window.removeEventListener('githydra-trackers', f)
  }, [])
  return v
}
const cfgOf = (list: TrackerCfg[], kind: string) => list.find(c => c.kind === kind)

/** One issue with its actions. `path` enables "Create branch". */
function IssueRow({ issue, cfg, path, onBranch }: { issue: TIssue; cfg: TrackerCfg; path?: string; onBranch?: () => void }) {
  const { ask, menu, toast } = useUi()
  const [status, setStatus] = useState(issue)
  const fail = (x: unknown) => toast(String(x), 'err')

  const createBranch = async () => {
    if (!path) return
    const name = await ask('Branch name', { initial: branchName(status.key, status.title), ok: 'Create & checkout' })
    if (!name) return
    try { await api.createBranch(path, name.trim(), null, true); toast(`Created and checked out ${name.trim()}`); onBranch?.() } catch (x) { fail(x) }
  }
  const changeStatus = async (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    try {
      const ts = await tk.transitions(cfg, status.key)
      if (!ts.length) return toast('No status changes are available for this issue')
      menu({ clientX: r.left, clientY: r.bottom + 4, preventDefault: () => {} }, ts.map(t => ({
        label: t.name,
        run: async () => {
          try {
            await tk.transition(cfg, status.key, t.id)
            setStatus({ ...status, status: t.name, status_type: t.status_type })
            toast(`${status.key} moved to ${t.name}`)
          } catch (x) { fail(x) }
        },
      })))
    } catch (x) { fail(x) }
  }
  const comment = async () => {
    const body = await ask(`Comment on ${status.key}`, { ok: 'Post comment' })
    if (!body?.trim()) return
    try { await tk.comment(cfg, status.key, body); toast('Comment posted') } catch (x) { fail(x) }
  }
  return (
    <div className="tk-row">
      <div className="tk-main">
        <div><code className="tk-key">{status.key}</code> <b>{status.title}</b></div>
        <div className="faint">
          <span className={'tk-st tk-st-' + status.status_type}>{status.status}</span> · {NAMES[status.tracker]}{status.assignee ? ` · ${status.assignee}` : ''}
        </div>
      </div>
      <div className="tk-acts">
        {path && <button className="tab" onClick={createBranch} title="Create and check out a branch named after this issue">Create branch</button>}
        <button className="tab" onClick={changeStatus}>Status ▾</button>
        <button className="tab" onClick={comment}>Comment</button>
        <button className="tab" onClick={() => hx.openUrl(status.url).catch(fail)}>Open</button>
      </div>
    </div>
  )
}

/** Modal listing my open issues from every connected tracker, with search. */
export function TrackerIssuesModal({ path, onClose, onChanged }: { path: string; onClose: () => void; onChanged?: () => void }) {
  const active = useActive()
  const [q, setQ] = useState('')
  const [items, setItems] = useState<TIssue[]>([])
  const [errs, setErrs] = useState<string[]>([])
  const [loading, setLoading] = useState(false)

  const load = useCallback(async (query: string) => {
    setLoading(true)
    const res = await Promise.all(active.map(c => (query ? tk.search(c, query) : tk.myIssues(c)).then(v => ({ v, e: '' }), x => ({ v: [] as TIssue[], e: `${NAMES[c.kind]}: ${x}` }))))
    setItems(res.flatMap(r => r.v))
    setErrs(res.map(r => r.e).filter(Boolean))
    setLoading(false)
  }, [active])
  useEffect(() => {
    const t = setTimeout(() => { if (active.length) load(q.trim()) }, q ? 350 : 0)
    return () => clearTimeout(t)
  }, [q, load, active.length])

  return (
    <Modal title="Tracker issues" wide onClose={onClose}>
      {active.length === 0 ? <div className="empty small">No issue tracker connected. Open Integrations &gt; Issue trackers to add Jira or Linear.</div> : <>
        <input className="search tk-search" placeholder="Search issues (text or key like ABC-123); empty shows my open issues" value={q} onChange={e => setQ(e.target.value)} autoFocus />
        {errs.map(e => <div key={e} className="faint tk-err">{e}</div>)}
        <div className="tk-list">
          {items.map(i => { const cfg = cfgOf(active, i.tracker); return cfg && <IssueRow key={i.tracker + i.key} issue={i} cfg={cfg} path={path} onBranch={() => { onChanged?.(); onClose() }} /> })}
          {!loading && items.length === 0 && !errs.length && <div className="empty small">{q ? 'No issues match.' : 'No open issues assigned to you.'}</div>}
          {loading && <div className="faint">Loading…</div>}
        </div>
      </>}
    </Modal>
  )
}

/** Looks the key up in each connected tracker and shows the first hit. */
function IssueByKey({ keyName, path, onClose, onChanged }: { keyName: string; path?: string; onClose: () => void; onChanged?: () => void }) {
  const active = useActive()
  const [hit, setHit] = useState<{ issue: TIssue; cfg: TrackerCfg } | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let dead = false
    ;(async () => {
      const errs: string[] = []
      for (const cfg of active) {
        try { const issue = await tk.get(cfg, keyName); if (!dead) setHit({ issue, cfg }); return } catch (x) { errs.push(String(x)) }
      }
      if (!dead) setErr(errs[0] ?? 'No tracker connected')
    })()
    return () => { dead = true }
  }, [active, keyName])
  return (
    <Modal title={keyName} onClose={onClose}>
      {hit ? <>
        <IssueRow issue={hit.issue} cfg={hit.cfg} path={path} onBranch={() => { onChanged?.(); onClose() }} />
        {hit.issue.description && <pre className="body tk-desc">{hit.issue.description}</pre>}
      </> : err ? <div className="empty small">{err}</div> : <div className="faint">Loading…</div>}
    </Modal>
  )
}

/** Clickable chips for issue keys found in `text`. Renders nothing when no tracker is connected. */
export function IssueChips({ text, path, onChanged }: { text: string; path?: string; onChanged?: () => void }) {
  const active = useActive()
  const [open, setOpen] = useState<string | null>(null)
  const keys = useMemo(() => (active.length ? extractKeys(text) : []), [text, active.length])
  if (!keys.length) return null
  return (
    <span className="tk-chips">
      {keys.map(k => <span key={k} className="tk-chip" title={`Open ${k}`} onClick={e => { e.stopPropagation(); setOpen(k) }} onDoubleClick={e => e.stopPropagation()}>{k}</span>)}
      {open && <span onClick={e => e.stopPropagation()}><IssueByKey keyName={open} path={path} onClose={() => setOpen(null)} onChanged={onChanged} /></span>}
    </span>
  )
}
