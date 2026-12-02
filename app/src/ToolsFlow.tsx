import { useCallback, useEffect, useState } from 'react'
import { fx, type BisectState, type FlowCfg, type FlowKind } from './api_features'
import { useUi } from './ui'
import { useAct, type PanelProps } from './ToolsUtil'

const KINDS: FlowKind[] = ['feature', 'release', 'hotfix']

export function FlowPanel({ path, onChanged }: PanelProps) {
  const { ask, confirm } = useUi()
  const act = useAct(onChanged)
  const [cfg, setCfg] = useState<FlowCfg | null>(null)
  const [branches, setBranches] = useState<Record<string, string[]>>({})
  const load = useCallback(async () => {
    const c = await fx.flowConfig(path)
    setCfg(c)
    if (c.initialized) {
      const out: Record<string, string[]> = {}
      for (const k of KINDS) out[k] = await fx.flowBranches(path, k)
      setBranches(out)
    }
  }, [path])
  useEffect(() => { load().catch(() => {}) }, [load])
  const run = async (label: string, fn: () => Promise<string>) => { if (await act(label, fn)) load().catch(() => {}) }
  if (!cfg) return <div className="faint">Loading…</div>
  const set = (k: keyof FlowCfg, v: string) => setCfg({ ...cfg, [k]: v })
  const field = (label: string, k: keyof FlowCfg) => (
    <label className="ft-field"><span>{label}</span><input value={String(cfg[k])} onChange={e => set(k, e.target.value)} /></label>
  )
  return (
    <div className="ft-panel">
      <h4>Gitflow {cfg.initialized ? <span className="ft-ok">initialised</span> : <span className="faint">not initialised</span>}</h4>
      <p className="faint">Plain-git implementation (no git-flow binary). Settings are stored in <code>gitflow.*</code> config keys, compatible with git-flow-avh.</p>
      <div className="ft-grid">
        {field('Production branch', 'main')}{field('Development branch', 'develop')}
        {field('Feature prefix', 'feature')}{field('Release prefix', 'release')}
        {field('Hotfix prefix', 'hotfix')}{field('Version tag prefix', 'version_tag')}
      </div>
      <button className="ft-btn" onClick={() => run('Gitflow init', () => fx.flowInit(path, cfg))}>{cfg.initialized ? 'Save settings' : 'Initialise Gitflow'}</button>
      {cfg.initialized && KINDS.map(k => (
        <div key={k} className="ft-block">
          <div className="ft-row"><b className="ft-cap">{k}s</b><span className="ft-sp" />
            <button className="ft-btn" onClick={async () => { const n = await ask(`Start ${k}`, { placeholder: k === 'feature' ? 'login-form' : '1.2.0' }); if (n) run(`Start ${k}`, () => fx.flowStart(path, k, n)) }}>Start {k}…</button>
          </div>
          {(branches[k] ?? []).length === 0 && <div className="faint">None open.</div>}
          {(branches[k] ?? []).map(n => (
            <div key={n} className="ft-row ft-item"><code>{cfg[k]}{n}</code><span className="ft-sp" />
              <button className="ft-btn" onClick={async () => {
                let msg: string | null = null
                if (k !== 'feature') {
                  msg = await ask(`Tag message for ${cfg.version_tag}${n}`, { initial: `${k === 'release' ? 'Release' : 'Hotfix'} ${n}` })
                  if (!msg) return
                }
                if (await confirm(`Finish ${k} ${n}? It is merged with --no-ff and the branch deleted.`, 'Finish')) run(`Finish ${k}`, () => fx.flowFinish(path, k, n, msg, false))
              }}>Finish</button></div>
          ))}
        </div>
      ))}
    </div>
  )
}

export function BisectPanel({ path, onChanged }: PanelProps) {
  const act = useAct(onChanged)
  const { ask } = useUi()
  const [st, setSt] = useState<BisectState | null>(null)
  useEffect(() => { fx.bisectStatus(path).then(setSt).catch(() => {}) }, [path])
  const step = async (label: string, fn: () => Promise<BisectState>) => {
    await act(label, async () => { const s = await fn(); setSt(s); return s.found ? `First bad commit: ${s.found.slice(0, 10)}` : s.output.split('\n')[0] || label })
  }
  if (!st) return <div className="faint">Loading…</div>
  return (
    <div className="ft-panel">
      <h4>Bisect</h4>
      {!st.active ? <>
        <p className="faint">Binary-search history for the commit that introduced a bug. Name a known bad commit (usually HEAD) and a known good one.</p>
        <button className="ft-btn" onClick={async () => {
          const good = await ask('Known good commit (sha, tag or branch)', { placeholder: 'v1.0.0' })
          if (!good) return
          const bad = await ask('Known bad commit', { initial: 'HEAD' })
          if (!bad) return
          step('Bisect start', () => fx.bisectStart(path, bad, [good]))
        }}>Start bisect…</button>
      </> : <>
        {st.found ? <div className="ft-found">First bad commit: <code>{st.found.slice(0, 10)}</code></div> : <>
          <div>Testing <code>{st.current?.slice(0, 10)}</code> <span className="faint">{st.subject}</span></div>
          <div className="faint">{st.left ?? '?'} commit{st.left === 1 ? '' : 's'} in range, about {st.steps ?? '?'} step{st.steps === 1 ? '' : 's'} left</div>
          <div className="ft-row">
            <button className="ft-btn good" onClick={() => step('Good', () => fx.bisectMark(path, 'good'))}>Good</button>
            <button className="ft-btn bad" onClick={() => step('Bad', () => fx.bisectMark(path, 'bad'))}>Bad</button>
            <button className="ft-btn" onClick={() => step('Skip', () => fx.bisectMark(path, 'skip'))}>Skip</button>
          </div></>}
        <button className="ft-btn" onClick={() => step('Bisect reset', () => fx.bisectReset(path))}>Reset (return to original branch)</button>
        {st.log.length > 0 && <pre className="ft-pre">{st.log.join('\n')}</pre>}
      </>}
    </div>
  )
}
