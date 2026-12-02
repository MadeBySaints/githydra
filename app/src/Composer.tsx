import { useState } from 'react'
import { aiApi } from './api_ai'
import { composeApi } from './api_compose'
import { AI_SETUP_HINT, configProblem, loadConfig } from './ailogic'
import { assign, parsePlan, type Draft } from './composelogic'
import { Modal, useUi } from './ui'

/** Split the uncommitted files into several commits, by hand or from an AI proposal you can edit. */
export function ComposerDialog({ path, files, onClose, onRun }: { path: string; files: string[]; onClose: () => void; onRun: (label: string, fn: () => Promise<unknown>) => void }) {
  const { confirm, toast } = useUi()
  const [drafts, setDrafts] = useState<Draft[]>([{ message: '', files: [] }])
  const [busy, setBusy] = useState(false)
  const where = (f: string) => drafts.findIndex(d => d.files.includes(f))
  const suggest = async () => {
    const cfg = loadConfig()
    const problem = configProblem(cfg, await aiApi.keyHas(cfg.provider).catch(() => false))
    if (problem) { toast(`${problem}. ${AI_SETUP_HINT}`, 'err'); return }
    if (!(await confirm(`Send the names and contents of your ${files.length} uncommitted files (including new files; .env and key files are held back) to your AI provider?`, 'Send'))) return
    setBusy(true)
    try { const r = await aiApi.compose(path, cfg, files); setDrafts(parsePlan(r.text, files)); toast(r.note ? `Proposed. ${r.note}.` : 'Proposed. Review before committing.') } catch (x) { toast(String(x), 'err') }
    setBusy(false)
  }
  const ready = drafts.filter(d => d.files.length)
  const valid = ready.length > 0 && ready.every(d => d.message.trim())
  const commit = async () => {
    if (!(await confirm(`Create ${ready.length} commit${ready.length === 1 ? '' : 's'}? Anything staged line by line is re-staged as whole files.`, 'Commit'))) return
    onClose()
    onRun('Compose commits', () => composeApi.apply(path, ready))
  }
  const move = (i: number, d: number) => setDrafts(p => { const j = i + d; if (j < 0 || j >= p.length) return p; const x = [...p]; [x[i], x[j]] = [x[j], x[i]]; return x })
  return (
    <Modal title="Compose commits" wide onClose={onClose}>
      <div className="row" style={{ justifyContent: 'flex-start' }}>
        <button className="tab ai-btn" disabled={busy || !files.length} onClick={suggest}>{busy ? 'Thinking…' : '✨ Suggest with AI'}</button>
        <button className="tab" onClick={() => setDrafts(p => [...p, { message: '', files: [] }])}>＋ Add commit</button>
      </div>
      {drafts.map((d, i) => (
        <div key={i} className="compose-draft">
          <div className="compose-head"><b>#{i + 1}</b><span className="faint">{d.files.length} file{d.files.length === 1 ? '' : 's'}</span>
            <button className="link" onClick={() => move(i, -1)}>↑</button><button className="link" onClick={() => move(i, 1)}>↓</button>
            {drafts.length > 1 && <button className="link" onClick={() => setDrafts(p => p.filter((_, k) => k !== i))}>Remove</button>}</div>
          <textarea rows={2} placeholder="Commit message" value={d.message} onChange={e => setDrafts(p => p.map((x, k) => k === i ? { ...x, message: e.target.value } : x))} />
        </div>
      ))}
      <h4>Files</h4>
      <div className="compose-files">{files.map(f => (
        <div key={f} className="more-row"><span className="grow ellipsis" title={f}>{f}</span>
          <select value={where(f)} onChange={e => setDrafts(p => assign(p, f, +e.target.value))}>
            <option value={-1}>Leave uncommitted</option>{drafts.map((_, i) => <option key={i} value={i}>Commit #{i + 1}</option>)}
          </select></div>
      ))}</div>
      <div className="row"><button className="tab" onClick={onClose}>Cancel</button>
        <button className="btn" style={{ width: 'auto', margin: 0, padding: '7px 18px' }} disabled={!valid} onClick={commit}>Create {ready.length} commit{ready.length === 1 ? '' : 's'}</button></div>
    </Modal>
  )
}
