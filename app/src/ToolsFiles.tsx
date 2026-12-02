import { useCallback, useEffect, useState } from 'react'
import { fx, type Hook } from './api_features'
import { useUi } from './ui'
import { useAct, type PanelProps } from './ToolsUtil'

export function HooksPanel({ path, onChanged }: PanelProps) {
  const act = useAct(onChanged)
  const { confirm } = useUi()
  const [hooks, setHooks] = useState<Hook[]>([])
  const [sel, setSel] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [dirty, setDirty] = useState(false)
  const load = useCallback(() => fx.hooks(path).then(setHooks).catch(() => {}), [path])
  useEffect(() => { load() }, [load])
  const openHook = async (n: string) => { setSel(n); setDirty(false); setText(await fx.hookRead(path, n)) }
  const run = async (label: string, fn: () => Promise<unknown>) => { if (await act(label, fn)) load() }
  const cur = hooks.find(h => h.name === sel)
  return (
    <div className="ft-panel ft-split">
      <div className="ft-list">
        {hooks.map(h => (
          <div key={h.name} className={'ft-item ft-row' + (h.name === sel ? ' sel' : '')} onClick={() => openHook(h.name)}>
            <span className={'ft-dot ' + h.state} title={h.state} /><span>{h.name}</span><span className="ft-sp" />
            {(h.state === 'enabled' || h.state === 'disabled') &&
              <input type="checkbox" title="Enabled" checked={h.state === 'enabled'} onClick={e => e.stopPropagation()} onChange={e => run('Hook', () => fx.hookEnable(path, h.name, e.target.checked))} />}
          </div>
        ))}
      </div>
      <div className="ft-edit">
        {!sel ? <div className="faint">Pick a hook. Green dot: enabled, grey: disabled (renamed to <code>name.disabled</code>), hollow: sample or none.</div> : <>
          <div className="ft-row"><b>{sel}</b><span className="faint">{cur?.state}</span><span className="ft-sp" />
            {cur?.state === 'sample' && <button className="ft-btn" onClick={() => run('Enable sample', async () => { await fx.hookEnable(path, sel, true); await openHook(sel) })}>Enable from sample</button>}
            <button className="ft-btn" disabled={!dirty} onClick={() => run('Save hook', async () => { await fx.hookWrite(path, sel, text); setDirty(false) })}>Save</button>
            {(cur?.state === 'enabled' || cur?.state === 'disabled') && <button className="ft-btn bad" onClick={async () => { if (await confirm(`Delete hook ${sel}?`, 'Delete')) run('Delete hook', async () => { await fx.hookDelete(path, sel); setSel(null) }) }}>Delete</button>}
          </div>
          <textarea className="ft-code" rows={16} spellCheck={false} placeholder="#!/bin/sh" value={text} onChange={e => { setText(e.target.value); setDirty(true) }} />
          <div className="faint">Saving writes the script and marks it executable. To commit without hooks, tick "Skip hooks" in the commit box.</div>
        </>}
      </div>
    </div>
  )
}

export function CleanPanel({ path, onChanged }: PanelProps) {
  const act = useAct(onChanged)
  const { confirm, toast } = useUi()
  const [ign, setIgn] = useState(false)
  const [list, setList] = useState<string[] | null>(null)
  const [pick, setPick] = useState<Set<string>>(new Set())
  const preview = async () => {
    try { const l = await fx.cleanPreview(path, ign); setList(l); setPick(new Set(l)) } catch (x) { toast(String(x), 'err') }
  }
  const toggle = (f: string) => setPick(p => { const n = new Set(p); if (n.has(f)) n.delete(f); else n.add(f); return n })
  return (
    <div className="ft-panel">
      <h4>Clean untracked files</h4>
      <p className="faint">Preview first; nothing is deleted until you confirm.</p>
      <div className="ft-row">
        <label className="check"><input type="checkbox" checked={ign} onChange={e => { setIgn(e.target.checked); setList(null) }} /> Include ignored files</label>
        <span className="ft-sp" /><button className="ft-btn" onClick={preview}>Preview (dry run)</button>
      </div>
      {list && (list.length === 0 ? <div className="faint">Nothing to clean.</div> : <>
        <div className="ft-scroll">{list.map(f => <label key={f} className="ft-row ft-item"><input type="checkbox" checked={pick.has(f)} onChange={() => toggle(f)} /><code>{f}</code></label>)}</div>
        <button className="ft-btn bad" disabled={pick.size === 0} onClick={async () => {
          if (await confirm(`Permanently delete ${pick.size} item(s)? This cannot be undone.`, 'Delete')) { if (await act('Clean', () => fx.cleanRun(path, [...pick], ign))) setList(null) }
        }}>Delete {pick.size} selected</button></>)}
    </div>
  )
}

export function IgnorePanel({ path, onChanged }: PanelProps) {
  const act = useAct(onChanged)
  const [local, setLocal] = useState(false)
  const [text, setText] = useState('')
  const [dirty, setDirty] = useState(false)
  const [pat, setPat] = useState('')
  const load = useCallback(() => fx.ignoreRead(path, local).then(t => { setText(t); setDirty(false) }).catch(() => {}), [path, local])
  useEffect(() => { load() }, [load])
  return (
    <div className="ft-panel">
      <h4>Ignore rules</h4>
      <div className="ft-row">
        <label className="check"><input type="radio" checked={!local} onChange={() => setLocal(false)} /> .gitignore (shared)</label>
        <label className="check"><input type="radio" checked={local} onChange={() => setLocal(true)} /> .git/info/exclude (just me)</label>
      </div>
      <textarea className="ft-code" rows={12} spellCheck={false} value={text} onChange={e => { setText(e.target.value); setDirty(true) }} />
      <div className="ft-row"><button className="ft-btn" disabled={!dirty} onClick={() => act('Save ignore file', async () => { await fx.ignoreWrite(path, local, text); setDirty(false); return 'Saved' })}>Save</button>
        <span className="ft-sp" />
        <input placeholder="Add pattern, e.g. *.log or /dist/" value={pat} onChange={e => setPat(e.target.value)} />
        <button className="ft-btn" disabled={!pat.trim()} onClick={async () => { if (await act('Ignore', () => fx.ignoreAdd(path, pat, local, null))) { setPat(''); load() } }}>Add</button></div>
    </div>
  )
}
