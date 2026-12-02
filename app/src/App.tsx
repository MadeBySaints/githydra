import { useCallback, useEffect, useState } from 'react'
import { ago, api, inTauri, type CommitRow, type FileChange, type RepoInfo } from './api'
import { GraphCell, graphWidth } from './Graph'

const LS_KEY = 'gitstar.repos'
const loadPaths = (): string[] => { try { return JSON.parse(localStorage.getItem(LS_KEY) || '[]') } catch { return [] } }

export default function App() {
  const [paths, setPaths] = useState<string[]>(loadPaths)
  const [active, setActive] = useState<string | null>(paths[0] ?? null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => localStorage.setItem(LS_KEY, JSON.stringify(paths)), [paths])

  const openFolder = async () => {
    try {
      const p = await api.pickFolder()
      if (!p) return
      await api.openRepo(p) // validates
      setPaths(prev => (prev.includes(p) ? prev : [...prev, p]))
      setActive(p); setError(null)
    } catch (x) { setError(String(x)) }
  }
  const close = (p: string) => {
    const next = paths.filter(q => q !== p)
    setPaths(next)
    if (active === p) setActive(next[0] ?? null)
  }

  if (!inTauri()) return <div className="empty"><h2>Gitstar</h2><p>Open this in the Gitstar desktop app (<code>pnpm tauri dev</code>).</p></div>

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><span className="star">★</span> Gitstar</div>
        {paths.map(p => (
          <button key={p} className={'tab' + (p === active ? ' active' : '')} onClick={() => setActive(p)} title={p}>
            {p.split(/[\\/]/).filter(Boolean).pop()}
            <span className="x" onClick={ev => { ev.stopPropagation(); close(p) }}>×</span>
          </button>
        ))}
        <button className="tab" onClick={openFolder} title="Open repository">＋</button>
        <div className="spacer" />
      </header>
      {error && <div className="error" onClick={() => setError(null)}>{error}</div>}
      {active ? <RepoView key={active} path={active} onError={setError} /> : (
        <div className="empty">
          <h2>Open a repository to begin</h2>
          <button className="btn" style={{ width: 220 }} onClick={openFolder}>Open repository…</button>
        </div>
      )}
    </div>
  )
}

function RepoView({ path, onError }: { path: string; onError: (m: string | null) => void }) {
  const [info, setInfo] = useState<RepoInfo | null>(null)
  const [rows, setRows] = useState<CommitRow[]>([])
  const [files, setFiles] = useState<FileChange[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [diff, setDiff] = useState<{ file: string; staged: boolean; text: string } | null>(null)
  const [msg, setMsg] = useState('')

  const refresh = useCallback(async () => {
    try {
      const [i, r, f] = await Promise.all([api.openRepo(path), api.log(path), api.status(path)])
      setInfo(i); setRows(r); setFiles(f)
    } catch (x) { onError(String(x)) }
  }, [path, onError])
  useEffect(() => { refresh() }, [refresh])
  useEffect(() => { const t = setInterval(() => api.status(path).then(setFiles).catch(() => {}), 3000); return () => clearInterval(t) }, [path])

  const run = async (fn: () => Promise<unknown>) => { try { await fn(); onError(null); await refresh() } catch (x) { onError(String(x)) } }
  const show = async (file: string, staged: boolean) => {
    try { setDiff({ file, staged, text: await api.diff(path, file, staged) }) } catch (x) { onError(String(x)) }
  }

  const staged = files.filter(f => f.staged)
  const unstaged = files.filter(f => f.unstaged)
  const gw = graphWidth(rows)

  return (
    <>
      <div className="main">
        <aside className="side">
          <div className="section"><h3>Local</h3>
            {info?.local.map(b => (
              <div key={b.name} className={'item' + (b.current ? ' current' : '')}>
                <span className="dot" />{b.name}
                {(b.ahead > 0 || b.behind > 0) && <span className="count">{b.ahead}↑ {b.behind}↓</span>}
              </div>
            ))}
          </div>
          <div className="section"><h3>Remote</h3>{info?.remotes.map(r => <div key={r} className="item"><span className="dot" />{r}</div>)}</div>
          <div className="section"><h3>Tags</h3>{info?.tags.map(t => <div key={t} className="item"><span className="dot" />{t}</div>)}</div>
          <div className="section"><h3>Stashes</h3>{info?.stashes.map((s, i) => <div key={i} className="item"><span className="dot" />{s}</div>)}</div>
          <div className="spacer" />
          <div className="ad">
            <small>Sponsored</small>
            <strong>BoardHydra</strong>
            <p>Run your whole team from one board. Free to start.</p>
            <a href="https://boardhydra.com" target="_blank" rel="noreferrer">Take a look →</a>
          </div>
        </aside>

        <section className="graph">
          {diff ? (
            <div className="diff">
              <div className="diff-head"><b>{diff.file}</b> <span className="badge">{diff.staged ? 'staged' : 'unstaged'}</span>
                <button className="tab" onClick={() => setDiff(null)}>Close ×</button></div>
              <pre>{diff.text.split('\n').map((l, i) => <div key={i} className={'dl ' + (l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : l[0] === '@' ? 'hunk' : '')}>{l || ' '}</div>)}</pre>
            </div>
          ) : (
            <>
              <div className="graph-head"><span>Branch / Tag</span><span style={{ width: gw }}>Graph</span><span>Message</span><span>Author</span><span>When</span></div>
              {rows.map(r => (
                <div key={r.id} className={'commit-row' + (r.id === selected ? ' selected' : '')} onClick={() => setSelected(r.id)}>
                  <span className="refs">{r.refs.map(x => <span key={x.kind + x.name} className={'badge ' + x.kind + (x.head ? ' head' : '')}>{x.name}</span>)}</span>
                  <GraphCell row={r} width={gw} />
                  <span className="msg" title={r.summary}>{r.summary}</span>
                  <span className="author">{r.author}</span>
                  <span className="when">{ago(r.time)}</span>
                </div>
              ))}
              {rows.length === 0 && info && <div className="empty small">No commits yet.</div>}
            </>
          )}
        </section>

        <aside className="detail">
          <FileList title={`Staged (${staged.length})`} items={staged} staged
            onAction={fs => run(() => api.unstage(path, fs))} onOpen={f => show(f, true)} actionLabel="Unstage all" />
          <FileList title={`Unstaged (${unstaged.length})`} items={unstaged}
            onAction={fs => run(() => api.stage(path, fs))} onOpen={f => show(f, false)} actionLabel="Stage all" />
          <div className="card">
            <h3>Commit{info?.head ? ` to ${info.head}` : ''}</h3>
            <textarea rows={4} placeholder="Summary" value={msg} onChange={e => setMsg(e.target.value)} />
            <button className="btn" disabled={!msg.trim() || staged.length === 0}
              onClick={() => run(async () => { await api.commit(path, msg); setMsg('') })}>Commit</button>
          </div>
        </aside>
      </div>
      <footer className="status">
        <span>● {info?.detached ? 'detached HEAD' : info?.head ?? '—'}</span>
        <span className="spacer" /><span>{path}</span><span>Gitstar 0.1.0</span>
      </footer>
    </>
  )
}

function FileList({ title, items, staged, onAction, onOpen, actionLabel }: {
  title: string; items: FileChange[]; staged?: boolean; actionLabel: string
  onAction: (files: string[]) => void; onOpen: (file: string) => void
}) {
  const mark = (f: FileChange) => (staged ? f.staged : f.unstaged) ?? ''
  const cls = (c: string) => (c === 'A' ? 'a' : c === 'D' ? 'd' : 'mod')
  return (
    <div className="card">
      <h3>{title}{items.length > 0 && <button className="link" onClick={() => onAction(items.map(f => f.path))}>{actionLabel}</button>}</h3>
      {items.length === 0 && <div className="faint">Nothing here</div>}
      {items.map(f => (
        <div key={f.path} className="file" onClick={() => onOpen(f.path)} title="View diff">
          <span className={'m ' + cls(mark(f))}>{mark(f)}</span>
          <span className="fname">{f.path}</span>
          <button className="link" onClick={ev => { ev.stopPropagation(); onAction([f.path]) }}>{staged ? '−' : '+'}</button>
        </div>
      ))}
    </div>
  )
}
