import { useEffect, useRef, useState } from 'react'
import { api, inTauri } from './api'
import { CloneDialog } from './CloneDialog'
import { LaunchpadModal } from './Hosting'
import { IntegrationsDialog } from './Integrations'
import { RepoView } from './RepoView'
import { UiProvider, useUi } from './ui'
import { Handle, SettingsDialog, UpdateBanner, useSettings, useUpdater } from './Settings'
import { WorkspaceDialog, loadWs, saveWs, type WsStore } from './Workspaces'
import { dropIndex, reorder } from './tabbar'

const LS_KEY = 'githydra.repos'
const loadPaths = (): string[] => { try { return JSON.parse(localStorage.getItem(LS_KEY) || '[]') } catch { return [] } }
const tabName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p

function Logo() {
  return <img className="logo" src="/logo-mark.png" alt="" height={30} />
}

export default function App() {
  return <UiProvider><Shell /></UiProvider>
}

function Shell() {
  const { toast, confirm } = useUi()
  const [ws, setWs] = useState<WsStore>(() => {
    const w = loadWs(); const legacy = loadPaths()
    if (legacy.length && !w.list.some(x => x.repos.length)) w.list[0].repos = legacy
    return w
  })
  const curWs = ws.list.find(w => w.name === ws.current) ?? ws.list[0]
  const paths = curWs.repos
  const setPaths = (f: (p: string[]) => string[]) => setWs(prev => ({ ...prev, list: prev.list.map(w => w.name === curWs.name ? { ...w, repos: f(w.repos) } : w) }))
  const [active, setActive] = useState<string | null>(paths[0] ?? null)
  const [dragTab, setDragTab] = useState<number | null>(null)
  const [overTab, setOverTab] = useState<{ i: number; after: boolean } | null>(null)
  const tabEls = useRef<(HTMLButtonElement | null)[]>([])
  /** Set for one tick after a real drag, so releasing over a tab does not also switch to it. */
  const moved = useRef(false)

  /**
   * Mouse-driven reorder. HTML5 drag and drop is unreliable inside WebView2 (the window is an OS
   * drop target and shows a "not allowed" cursor), so the tab strip hit-tests the tab rects itself.
   */
  const startTabDrag = (e: React.MouseEvent, i: number) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.x')) return
    const x0 = e.clientX
    let dragging = false
    const hit = (x: number, y: number) => {
      for (let k = 0; k < tabEls.current.length; k++) {
        const el = tabEls.current[k]
        if (!el) continue
        const r = el.getBoundingClientRect()
        if (x >= r.left && x <= r.right && y >= r.top - 4 && y <= r.bottom + 4) return { i: k, after: x > r.left + r.width / 2 }
      }
      return null
    }
    const move = (m: MouseEvent) => {
      if (!dragging && Math.abs(m.clientX - x0) < 4) return
      if (!dragging) { dragging = true; setDragTab(i) }
      setOverTab(hit(m.clientX, m.clientY))
    }
    const up = (m: MouseEvent) => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up)
      if (dragging) {
        const h = hit(m.clientX, m.clientY)
        if (h) {
          const next = reorder(paths, i, dropIndex(i, h.i, h.after))
          if (next !== paths) setPaths(() => next)
        }
        moved.current = true
        window.setTimeout(() => { moved.current = false }, 0)
      }
      setDragTab(null); setOverTab(null)
    }
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up)
  }
  const [clone, setClone] = useState(false)
  const [launchpad, setLaunchpad] = useState(false)
  const [integ, setInteg] = useState(false)
  const [showWs, setShowWs] = useState(false)
  const [showSet, setShowSet] = useState(false)
  const [st, upd] = useSettings()
  const updater = useUpdater()

  useEffect(() => { saveWs(ws) }, [ws])
  useEffect(() => { if (!active || !paths.includes(active)) setActive(paths[0] ?? null) }, [ws.current]) // eslint-disable-line react-hooks/exhaustive-deps

  const add = (p: string) => { setPaths(prev => (prev.includes(p) ? prev : [...prev, p])); setActive(p) }
  const openFolder = async () => {
    const p = await api.pickFolder('Open a Git repository')
    if (!p) return
    try { await api.openRepo(p); add(p) } catch {
      if (await confirm(`${p} is not a Git repository. Initialize one here?`, 'git init')) {
        try { await api.init(p); add(p) } catch (x) { toast(String(x), 'err') }
      }
    }
  }
  const close = (p: string) => {
    const next = paths.filter(q => q !== p)
    setPaths(() => next)
    if (active === p) setActive(next[0] ?? null)
  }

  if (!inTauri()) return <div className="empty"><h2>Githydra</h2><p>Open this in the Githydra desktop app (<code>pnpm tauri dev</code>).</p></div>

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><Logo /> Githydra</div>
        <select className="ws-switch" value={ws.current} onChange={e => setWs({ ...ws, current: e.target.value })} title="Workspace">
          {ws.list.map(w => <option key={w.name}>{w.name}</option>)}
        </select>
        <button className="tab" onClick={() => setShowWs(true)} title="Manage workspaces and bulk fetch/pull">Workspaces</button>
        {paths.map((p, i) => (
          <button key={p} ref={el => { tabEls.current[i] = el }}
            className={'tab repo-tab' + (p === active ? ' active' : '')
              + (dragTab === i ? ' dragging' : '')
              + (dragTab !== null && overTab?.i === i ? (overTab.after ? ' drop-after' : ' drop-before') : '')}
            onClick={() => { if (moved.current) return; setActive(p) }} title={p}
            onMouseDown={e => startTabDrag(e, i)}>
            {tabName(p)}<span className="x" onClick={ev => { ev.stopPropagation(); close(p) }}>×</span>
          </button>
        ))}
        <button className="tab" onClick={openFolder} title="Open a repository">＋ Open</button>
        <button className="tab" onClick={() => setClone(true)} title="Clone from a URL, GitHub or Forgejo">⇩ Clone</button>
        <button className="tab" onClick={() => setLaunchpad(true)} title="My PRs, review requests, issues and repos across providers">🚀 Launchpad</button>
        <span className="spacer" />
        <button className="tab" onClick={() => upd({ sideOpen: !st.sideOpen })} title="Toggle left panel">{st.sideOpen ? '◧' : '▯'}</button>
        <button className="tab" onClick={() => upd({ detailOpen: !st.detailOpen })} title="Toggle right panel">{st.detailOpen ? '◨' : '▯'}</button>
        <button className="tab" onClick={() => setInteg(true)} title="Connect code hosts, issue trackers, editors and AI agents">🔌 Integrations</button>
        <button className="tab" onClick={() => setShowSet(true)} title="Settings">⚙</button>
      </header>
      <UpdateBanner u={updater} />
      {active
        ? <RepoView key={active} path={active} st={st} upd={upd} />
        : <div className="empty">
            <h2>Open a repository to begin</h2>
            <div style={{ display: 'flex', gap: 10 }}>
              <button className="btn" style={{ width: 180 }} onClick={openFolder}>Open repository…</button>
              <button className="btn" style={{ width: 180 }} onClick={() => setClone(true)}>Clone / import…</button>
            </div>
          </div>}
      {active && <><Handle side="side" s={st} upd={upd} /><Handle side="detail" s={st} upd={upd} /></>}
      {showWs && <WorkspaceDialog ws={ws} setWs={setWs} open={p => { setActive(p) }} onClose={() => setShowWs(false)} />}
      {showSet && <SettingsDialog s={st} upd={upd} u={updater} onClose={() => setShowSet(false)} />}
      {clone && <CloneDialog onClose={() => setClone(false)} onOpen={add} />}
      {integ && <IntegrationsDialog onClose={() => setInteg(false)} />}
      {launchpad && <LaunchpadModal localRepos={paths} onOpen={add} onClose={() => setLaunchpad(false)} />}
    </div>
  )
}
