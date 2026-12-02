import { useEffect, useState } from 'react'
import { api } from './api'
import { Modal, useUi } from './ui'

export type Workspace = { name: string; repos: string[] }
export type WsStore = { list: Workspace[]; current: string }
const KEY = 'githydra.workspaces'
export const loadWs = (): WsStore => {
  try { const v = JSON.parse(localStorage.getItem(KEY) || ''); if (v?.list?.length) return v } catch { /* ignore */ }
  return { list: [{ name: 'Default', repos: [] }], current: 'Default' }
}
export const saveWs = (w: WsStore) => { try { localStorage.setItem(KEY, JSON.stringify(w)) } catch { /* ignore */ } }

type Row = { path: string; branch?: string; ahead?: number; behind?: number; dirty?: number; err?: string; msg?: string; busy?: boolean }
const nm = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p

export function WorkspaceDialog({ ws, setWs, open, onClose }: { ws: WsStore; setWs: (w: WsStore) => void; open: (p: string) => void; onClose: () => void }) {
  const { ask, confirm, toast } = useUi()
  const cur = ws.list.find(w => w.name === ws.current) ?? ws.list[0]
  const [rows, setRows] = useState<Record<string, Row>>({})
  const patch = (path: string, r: Partial<Row>) => setRows(prev => ({ ...prev, [path]: { ...prev[path], path, ...r } }))

  const refresh = async (path: string) => {
    try {
      const [info, st] = await Promise.all([api.openRepo(path), api.status(path)])
      const b = info.local.find(x => x.current)
      patch(path, { branch: info.head ?? '(detached)', ahead: b?.ahead ?? 0, behind: b?.behind ?? 0, dirty: st.length, err: undefined, busy: false })
    } catch (x) { patch(path, { err: String(x), busy: false }) }
  }
  const refreshAll = () => cur.repos.forEach(refresh)
  useEffect(() => { refreshAll() }, [cur.name]) // eslint-disable-line react-hooks/exhaustive-deps

  const bulk = async (label: string, fn: (p: string) => Promise<string>) => {
    await Promise.all(cur.repos.map(async p => {
      patch(p, { busy: true, msg: undefined })
      try { patch(p, { msg: (await fn(p)).split('\n')[0].slice(0, 80) }) } catch (x) { patch(p, { err: String(x) }) }
      await refresh(p)
    }))
    toast(label + ' finished for ' + cur.repos.length + ' repositories')
  }
  const edit = (f: (w: Workspace) => Workspace) => setWs({ ...ws, list: ws.list.map(w => w.name === cur.name ? f(w) : w) })

  const create = async () => {
    const name = await ask('New workspace name'); if (!name) return
    if (ws.list.some(w => w.name === name)) return toast('A workspace with that name exists', 'err')
    setWs({ list: [...ws.list, { name, repos: [] }], current: name })
  }
  const remove = async () => {
    if (ws.list.length < 2) return toast('Keep at least one workspace', 'err')
    if (!(await confirm(`Delete workspace "${cur.name}"? Repositories stay on disk.`, 'Delete'))) return
    const list = ws.list.filter(w => w.name !== cur.name); setWs({ list, current: list[0].name })
  }
  const addRepo = async () => {
    const p = await api.pickFolder('Add a repository to ' + cur.name); if (!p) return
    try { await api.openRepo(p); if (!cur.repos.includes(p)) edit(w => ({ ...w, repos: [...w.repos, p] })) } catch { toast(p + ' is not a Git repository', 'err') }
  }

  return (
    <Modal title="Workspaces" onClose={onClose} wide>
      <div className="row" style={{ justifyContent: 'flex-start' }}>
        <select value={cur.name} onChange={e => setWs({ ...ws, current: e.target.value })}>{ws.list.map(w => <option key={w.name}>{w.name}</option>)}</select>
        <button className="tab" onClick={create}>New</button>
        <button className="tab" onClick={remove}>Delete</button>
        <span className="spacer" />
        <button className="tab" onClick={addRepo}>Add repository</button>
      </div>
      <div className="row" style={{ justifyContent: 'flex-start' }}>
        <button className="tab" onClick={() => bulk('Fetch', p => api.fetch(p))}>Fetch all</button>
        <button className="tab" onClick={() => bulk('Pull', p => api.pull(p, false))}>Pull all</button>
        <button className="tab" onClick={refreshAll}>Refresh status</button>
      </div>
      {cur.repos.length === 0 ? <p className="faint">No repositories in this workspace yet.</p> :
        <table className="ws-table"><thead><tr><th>Repository</th><th>Branch</th><th>Ahead/Behind</th><th>Changes</th><th /></tr></thead>
          <tbody>{cur.repos.map(p => { const r = rows[p] ?? { path: p }; return (
            <tr key={p}>
              <td title={p}>{nm(p)}{r.msg && <div className="faint">{r.msg}</div>}{r.err && <div className="ws-err">{r.err.slice(0, 120)}</div>}</td>
              <td>{r.busy ? '...' : r.branch ?? ''}</td>
              <td>{r.ahead !== undefined && <>↑{r.ahead} ↓{r.behind}</>}</td>
              <td className={r.dirty ? 'ws-dirty' : 'ws-ok'}>{r.dirty === undefined ? '' : r.dirty ? `${r.dirty} changed` : 'clean'}</td>
              <td><button className="link" onClick={() => { open(p); onClose() }}>Open</button>
                <button className="link" onClick={() => edit(w => ({ ...w, repos: w.repos.filter(q => q !== p) }))}>Remove</button></td>
            </tr>) })}</tbody></table>}
    </Modal>
  )
}
