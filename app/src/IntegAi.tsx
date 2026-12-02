import { useEffect, useState } from 'react'
import { aiApi } from './api_ai'
import { AI_SETUP_HINT, PROVIDERS, configProblem, loadConfig, providerDefault, saveConfig, type AiConfig, type AiProvider } from './ailogic'
import { useUi } from './ui'

/** Optional bring-your-own-key AI assistant settings. Keys go to the OS keychain only. */
export function AiPanel() {
  const { toast, confirm } = useUi()
  const [cfg, setCfg] = useState<AiConfig>(loadConfig)
  const [hasKey, setHasKey] = useState(false)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  useEffect(() => { aiApi.keyHas(cfg.provider).then(setHasKey).catch(() => setHasKey(false)) }, [cfg.provider])
  const upd = (c: AiConfig) => { setCfg(c); saveConfig(c); setResult(null) }
  const pick = (p: AiProvider) => { setKey(''); upd({ ...cfg, provider: p, model: providerDefault(p) }) }
  const saveKey = async () => {
    try { await aiApi.keySet(cfg.provider, key); setKey(''); setHasKey(true); toast('API key saved to the OS keychain') } catch (x) { toast(String(x), 'err') }
  }
  const removeKey = async () => {
    if (!(await confirm('Remove the saved API key from the OS keychain?', 'Remove'))) return
    try { await aiApi.keyDelete(cfg.provider); setHasKey(false) } catch (x) { toast(String(x), 'err') }
  }
  const test = async () => {
    setBusy(true); setResult(null)
    try { setResult({ ok: true, text: `Connected. Model replied: ${await aiApi.test(cfg)}` }) } catch (x) { setResult({ ok: false, text: String(x) }) }
    setBusy(false)
  }
  const problem = configProblem(cfg, hasKey)
  const custom = cfg.provider === 'custom'
  return (
    <div className="ai-panel">
      <p className="faint">Optional and free: bring your own API key. Githydra never proxies requests and has no telemetry; calls go straight from this computer to the provider you pick.</p>
      <div className="ai-notice">Staged diffs, commit contents and branch diffs are sent to the selected provider only when you click a generate or explain button. The Test button sends no repository data.</div>
      <label className="ai-row"><span>Provider</span>
        <select value={cfg.provider} onChange={e => pick(e.target.value as AiProvider)}>{PROVIDERS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
      {custom && <label className="ai-row"><span>Base URL</span>
        <input placeholder="http://localhost:11434/v1" value={cfg.baseUrl} onChange={e => upd({ ...cfg, baseUrl: e.target.value })} /></label>}
      <label className="ai-row"><span>Model</span>
        <input placeholder={custom ? 'e.g. llama3.1' : providerDefault(cfg.provider)} value={cfg.model} onChange={e => upd({ ...cfg, model: e.target.value })} /></label>
      <div className="ai-row"><span>API key{custom ? ' (optional)' : ''}</span>
        <input type="password" autoComplete="off" placeholder={hasKey ? 'Saved in keychain (enter a new one to replace)' : 'Paste key'} value={key} onChange={e => setKey(e.target.value)} />
        <button className="tab" disabled={!key.trim()} onClick={saveKey}>Save</button>
        {hasKey && <button className="tab" onClick={removeKey}>Remove</button>}</div>
      <label className="check"><input type="checkbox" checked={cfg.conventional} onChange={e => upd({ ...cfg, conventional: e.target.checked })} /> Conventional Commits style for generated messages</label>
      <div className="ai-row"><button className="tab" disabled={busy || !!problem} onClick={test}>{busy ? 'Testing...' : 'Test connection'}</button>
        {problem && <span className="faint">{problem}</span>}</div>
      {result && <div className={'ai-result ' + (result.ok ? 'ok' : 'bad')}>{result.text}</div>}
      <p className="faint">Non-secret settings are stored locally in this app. Keys are stored only in your OS keychain under <code>ai:{cfg.provider}</code>.</p>
    </div>
  )
}

/** Run an AI call after checking the saved settings; returns null (with a toast) if not ready. */
async function ready(toast: (m: string, k?: 'ok' | 'err') => void): Promise<AiConfig | null> {
  const cfg = loadConfig()
  let has = false
  try { has = await aiApi.keyHas(cfg.provider) } catch { /* treated as no key */ }
  const p = configProblem(cfg, has)
  if (p) { toast(`${p}. ${AI_SETUP_HINT}`, 'err'); return null }
  return cfg
}

/** "Generate" button for the commit box: writes a message from the staged diff. */
export function AiGenerateButton({ path, msg, setMsg, disabled }: { path: string; msg: string; setMsg: (m: string) => void; disabled?: boolean }) {
  const { toast, confirm } = useUi()
  const [busy, setBusy] = useState(false)
  const run = async () => {
    const cfg = await ready(toast)
    if (!cfg) return
    if (msg.trim() && !(await confirm('Replace the current message with an AI-generated one? The staged diff will be sent to your AI provider.', 'Generate'))) return
    setBusy(true)
    try {
      const r = await aiApi.commitMessage(path, cfg)
      setMsg(r.text)
      toast(r.note ? `Generated. ${r.note}.` : 'Generated. Review before committing.')
    } catch (x) { toast(String(x), 'err') }
    setBusy(false)
  }
  return <button className="tab ai-btn" disabled={busy || disabled} title="Generate a commit message from the staged diff with your own AI key (sends the staged diff to your provider)" onClick={run}>{busy ? 'Generating...' : '✨ Generate'}</button>
}

/** "Explain this commit" button with an inline summary. */
export function AiExplain({ path, sha }: { path: string; sha: string }) {
  const { toast } = useUi()
  const [busy, setBusy] = useState(false)
  const [out, setOut] = useState<{ sha: string; text: string; note: string } | null>(null)
  const run = async () => {
    const cfg = await ready(toast)
    if (!cfg) return
    setBusy(true)
    try { const r = await aiApi.explainCommit(path, cfg, sha); setOut({ sha, ...r }) } catch (x) { toast(String(x), 'err') }
    setBusy(false)
  }
  const mine = out && out.sha === sha ? out : null
  return (
    <div className="ai-explain">
      <button className="tab ai-btn" disabled={busy} title="Sends this commit's diff to your AI provider" onClick={run}>{busy ? 'Explaining...' : '✨ Explain this commit'}</button>
      {mine && <div className="ai-result"><pre className="body">{mine.text}</pre>{mine.note && <div className="faint">{mine.note}.</div>}</div>}
    </div>
  )
}

/** Suggest a PR title and description from the branch commits and diff. */
export function AiPrSuggest({ path, head, base, onUse }: { path: string; head: string; base: string; onUse: (title: string, body: string) => void }) {
  const { toast, confirm } = useUi()
  const [busy, setBusy] = useState(false)
  const run = async () => {
    const cfg = await ready(toast)
    if (!cfg) return
    if (!(await confirm(`Send the commits and diff of ${head || 'HEAD'} against ${base} to your AI provider to suggest a title and description?`, 'Suggest'))) return
    setBusy(true)
    try { const r = await aiApi.prText(path, cfg, base, head); onUse(r.title, r.body); toast(r.note ? `Suggested. ${r.note}.` : 'Suggested. Review before creating.') } catch (x) { toast(String(x), 'err') }
    setBusy(false)
  }
  return <button className="tab ai-btn" disabled={busy || !base.trim()} onClick={run}>{busy ? 'Thinking...' : '✨ Suggest title and description'}</button>
}
