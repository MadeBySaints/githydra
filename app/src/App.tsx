import { useEffect, useState } from 'react'
import { api, inTauri } from './api'
import { CloneDialog } from './CloneDialog'
import { RepoView } from './RepoView'
import { UiProvider, useUi } from './ui'

const LS_KEY = 'githydra.repos'
const loadPaths = (): string[] => { try { return JSON.parse(localStorage.getItem(LS_KEY) || '[]') } catch { return [] } }
const tabName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p

function Logo() {
  return (
    <svg className="logo" width="22" height="22" viewBox="0 0 1024 1024" aria-hidden="true">
      <g fill="none" stroke="#f2c35b" strokeWidth="64" strokeLinecap="round">
        <path d="M512 840V560" /><path d="M512 640C512 520 300 540 300 380" /><path d="M512 640C512 520 724 540 724 380" /><path d="M512 560C512 470 512 400 512 300" />
      </g>
      <g fill="#f2c35b"><circle cx="300" cy="340" r="66" /><circle cx="724" cy="340" r="66" /><circle cx="512" cy="256" r="72" /><circle cx="512" cy="860" r="54" /></g>
    </svg>
  )
}

export default function App() {
  return <UiProvider><Shell /></UiProvider>
}

function Shell() {
  const { toast, confirm } = useUi()
  const [paths, setPaths] = useState<string[]>(loadPaths)
  const [active, setActive] = useState<string | null>(paths[0] ?? null)
  const [clone, setClone] = useState(false)

  useEffect(() => { localStorage.setItem(LS_KEY, JSON.stringify(paths)) }, [paths])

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
    setPaths(next)
    if (active === p) setActive(next[0] ?? null)
  }

  if (!inTauri()) return <div className="empty"><h2>Githydra</h2><p>Open this in the Githydra desktop app (<code>pnpm tauri dev</code>).</p></div>

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><Logo /> Githydra</div>
        {paths.map(p => (
          <button key={p} className={'tab' + (p === active ? ' active' : '')} onClick={() => setActive(p)} title={p}>
            {tabName(p)}<span className="x" onClick={ev => { ev.stopPropagation(); close(p) }}>×</span>
          </button>
        ))}
        <button className="tab" onClick={openFolder} title="Open a repository">＋ Open</button>
        <button className="tab" onClick={() => setClone(true)} title="Clone from a URL, GitHub or Forgejo">⇩ Clone</button>
      </header>
      {active
        ? <RepoView key={active} path={active} />
        : <div className="empty">
            <h2>Open a repository to begin</h2>
            <div style={{ display: 'flex', gap: 10 }}>
              <button className="btn" style={{ width: 180 }} onClick={openFolder}>Open repository…</button>
              <button className="btn" style={{ width: 180 }} onClick={() => setClone(true)}>Clone / import…</button>
            </div>
          </div>}
      {clone && <CloneDialog onClose={() => setClone(false)} onOpen={add} />}
    </div>
  )
}
