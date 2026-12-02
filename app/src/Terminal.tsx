import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, type Worktree } from './api'
import { addTab, append, closeTab, getTerms, remember, setTerms, type Terms, type TermTab } from './termstore'

/** State and actions for a repository's terminal tabs. App output always goes to the first tab. */
export function useTerminals(repo: string) {
  const [t, setT] = useState<Terms>(() => getTerms(repo))
  const change = useCallback((f: (t: Terms) => Terms) => setT(old => { const n = f(old); setTerms(repo, n); return n }), [repo])
  return useMemo(() => ({
    t, change,
    log: (line: string) => change(x => append({ ...x, open: true }, 0, line)),
    toggle: () => change(x => ({ ...x, open: !x.open })),
  }), [t, change])
}

export function TerminalPanel({ term, trees, onRan }: { term: ReturnType<typeof useTerminals>; trees: Worktree[]; onRan: () => void }) {
  const { t, change } = term
  const tab = t.tabs.find(x => x.id === t.active) ?? t.tabs[0]
  const repo = t.tabs[0].dir
  const run = async (line: string) => {
    const id = tab.id, dir = tab.dir
    change(x => remember(append(x, id, '> ' + line), id, line))
    try {
      const r = await api.terminal(dir, line)
      change(x => append(x, id, r.output.trimEnd() + (r.code ? `\n(exit ${r.code})` : '')))
    } catch (x) { change(s => append(s, id, String(x))) }
    onRan()
  }
  return (
    <div className="terminal">
      <div className="term-head">
        {t.tabs.map(x => (
          <button key={x.id} className={'term-tab' + (x.id === tab.id ? ' on' : '')} title={x.dir} onClick={() => change(s => ({ ...s, active: x.id }))}>
            {x.title}{x.id !== 0 && <span className="x" onClick={e => { e.stopPropagation(); change(s => closeTab(s, x.id)) }}>×</span>}
          </button>
        ))}
        <button className="term-tab" title="New terminal tab in the repository folder" onClick={() => change(s => addTab(s, repo, 'Shell'))}>＋</button>
        {trees.length > 1 && <select value="" title="New terminal tab in a worktree" onChange={e => { const w = trees.find(x => x.path === e.target.value); if (w) change(s => addTab(s, w.path, w.branch || 'worktree')) }}>
          <option value="">＋ worktree…</option>{trees.slice(1).map(w => <option key={w.path} value={w.path}>{w.branch || w.path}</option>)}
        </select>}
        <button className="link" onClick={term.toggle}>✕</button>
      </div>
      <TermBody key={tab.id} tab={tab} onRun={run} />
    </div>
  )
}

function TermBody({ tab, onRun }: { tab: TermTab; onRun: (line: string) => void }) {
  const [v, setV] = useState('')
  const [back, setBack] = useState(0)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView() }, [tab.lines])
  const recall = (n: number) => { const k = Math.max(0, Math.min(n, tab.history.length)); setBack(k); setV(k ? tab.history[tab.history.length - k] : '') }
  return <>
    <div className="term-body">{tab.lines.map((l, i) => <pre key={i} className={l.startsWith('$') || l.startsWith('>') ? 'cmd' : ''}>{l}</pre>)}<div ref={end} /></div>
    <form onSubmit={e => { e.preventDefault(); if (v.trim()) { onRun(v.trim()); setV(''); setBack(0) } }}>
      <input autoFocus placeholder={`git status   (${tab.dir})`} value={v} onChange={e => setV(e.target.value)}
        onKeyDown={e => { if (e.key === 'ArrowUp') { e.preventDefault(); recall(back + 1) } else if (e.key === 'ArrowDown') { e.preventDefault(); recall(back - 1) } }} />
    </form>
  </>
}
