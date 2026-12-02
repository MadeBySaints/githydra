import { useEffect, useState } from 'react'
import { CC_TYPES, EMOJI, commitOpts, conventionalMessage, fx, setCommitOpts, type Item, type StoreKind } from './api_features'
import { Modal, useUi } from './ui'

/** Saved templates / snippets stored in the app data dir. With onInsert it doubles as a picker. */
export function ItemsPanel({ kind, onInsert }: { kind: StoreKind; onInsert?: (body: string) => void }) {
  const { toast, confirm } = useUi()
  const [items, setItems] = useState<Item[]>([])
  const [edit, setEdit] = useState<Item | null>(null)
  useEffect(() => { fx.items(kind).then(setItems).catch(x => toast(String(x), 'err')) }, [kind, toast])
  const label = kind === 'snippets' ? 'snippet' : 'template'
  const save = async () => {
    if (!edit) return
    try { setItems(await fx.itemSave(kind, edit)); setEdit(null) } catch (x) { toast(String(x), 'err') }
  }
  return (
    <div className="ft-panel">
      {!onInsert && <h4>{kind === 'snippets' ? 'Snippets' : 'Commit templates'}</h4>}
      <div className="ft-row"><span className="faint">Saved in the app data folder, shared across repositories.</span><span className="ft-sp" />
        <button className="ft-btn" onClick={() => setEdit({ id: '', name: '', body: '' })}>New {label}</button></div>
      {edit && <div className="ft-block">
        <input placeholder="Name" value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} />
        <textarea className="ft-code" rows={6} placeholder="Text" value={edit.body} onChange={e => setEdit({ ...edit, body: e.target.value })} />
        <div className="ft-row"><button className="ft-btn" onClick={save}>Save</button><button className="ft-btn" onClick={() => setEdit(null)}>Cancel</button></div>
      </div>}
      {items.length === 0 && !edit && <div className="faint">No {label}s yet.</div>}
      {items.map(i => (
        <div key={i.id} className="ft-item ft-block">
          <div className="ft-row"><b>{i.name}</b><span className="ft-sp" />
            {onInsert && <button className="ft-btn" onClick={() => onInsert(i.body)}>Insert</button>}
            <button className="ft-btn" onClick={() => setEdit(i)}>Edit</button>
            <button className="ft-btn bad" onClick={async () => { if (await confirm(`Delete ${label} "${i.name}"?`, 'Delete')) setItems(await fx.itemDelete(kind, i.id)) }}>Delete</button></div>
          <pre className="ft-pre">{i.body}</pre>
        </div>
      ))}
    </div>
  )
}

function Conventional({ onUse }: { onUse: (m: string) => void }) {
  const [o, setO] = useState({ type: 'feat', scope: '', breaking: false, subject: '', body: '', breakingNote: '' })
  const set = <K extends keyof typeof o>(k: K, v: (typeof o)[K]) => setO({ ...o, [k]: v })
  return (
    <div className="ft-panel">
      <div className="ft-row">
        <select value={o.type} onChange={e => set('type', e.target.value)}>{CC_TYPES.map(([t, d]) => <option key={t} value={t}>{t}: {d}</option>)}</select>
        <input placeholder="scope (optional)" value={o.scope} onChange={e => set('scope', e.target.value)} />
        <label className="check"><input type="checkbox" checked={o.breaking} onChange={e => set('breaking', e.target.checked)} /> Breaking</label>
      </div>
      <input placeholder="Short description" value={o.subject} onChange={e => set('subject', e.target.value)} />
      <textarea className="ft-code" rows={4} placeholder="Body (optional)" value={o.body} onChange={e => set('body', e.target.value)} />
      {o.breaking && <input placeholder="Breaking change note" value={o.breakingNote} onChange={e => set('breakingNote', e.target.value)} />}
      <pre className="ft-pre">{o.subject.trim() ? conventionalMessage(o) : 'type(scope): description'}</pre>
      <button className="ft-btn" disabled={!o.subject.trim()} onClick={() => onUse(conventionalMessage(o))}>Use this message</button>
    </div>
  )
}

/** Template / conventional commit / emoji / snippet picker for the commit message box. */
export function MessageHelper({ path, msg, setMsg, onClose }: { path: string; msg: string; setMsg: (m: string) => void; onClose: () => void }) {
  const [tab, setTab] = useState<'template' | 'conventional' | 'emoji' | 'snippets'>('template')
  const [repoTpl, setRepoTpl] = useState<string | null>(null)
  useEffect(() => { fx.repoTemplate(path).then(setRepoTpl).catch(() => {}) }, [path])
  const use = (m: string) => { setMsg(m); onClose() }
  const append = (t: string) => { setMsg(msg ? msg + (msg.endsWith('\n') ? '' : '\n') + t : t); onClose() }
  return (
    <Modal title="Commit message helper" onClose={onClose} wide>
      <div className="ft-tabs">
        {(['template', 'conventional', 'emoji', 'snippets'] as const).map(t => <button key={t} className={'ft-tab' + (tab === t ? ' active' : '')} onClick={() => setTab(t)}>{t}</button>)}
      </div>
      {tab === 'template' && <>
        {repoTpl !== null && <div className="ft-block"><div className="ft-row"><b>Repository template</b><span className="faint">commit.template</span><span className="ft-sp" /><button className="ft-btn" onClick={() => use(repoTpl)}>Insert</button></div><pre className="ft-pre">{repoTpl}</pre></div>}
        <ItemsPanel kind="templates" onInsert={use} />
      </>}
      {tab === 'conventional' && <Conventional onUse={use} />}
      {tab === 'emoji' && <div className="ft-emoji">{EMOJI.map(([e, d]) => <button key={e} title={d} className="ft-emo" onClick={() => use(msg.startsWith(e) ? msg : `${e} ${msg}`)}>{e}</button>)}</div>}
      {tab === 'snippets' && <ItemsPanel kind="snippets" onInsert={append} />}
    </Modal>
  )
}

/** Sign / skip-hooks toggles and the message helper button, shown inside the commit box. */
export function CommitExtras({ path, msg, setMsg }: { path: string; msg: string; setMsg: (m: string) => void }) {
  const [sign, setSign] = useState<boolean>(commitOpts.sign ?? false)
  const [skip, setSkip] = useState(commitOpts.noVerify)
  const [help, setHelp] = useState(false)
  const [cfgOn, setCfgOn] = useState(false)
  useEffect(() => {
    let live = true
    fx.signingGet(path, 'effective').then(s => { if (live) { setCfgOn(s.gpgsign); setSign(s.gpgsign); setCommitOpts({ sign: s.gpgsign }) } }).catch(() => { setCommitOpts({ sign: false }) })
    return () => { live = false }
  }, [path])
  return (
    <div className="ft-commit">
      <label className="check" title="Signs with gpg.format / user.signingkey (set up under Tools > Signing)"><input type="checkbox" checked={sign} onChange={e => { setSign(e.target.checked); setCommitOpts({ sign: e.target.checked }) }} /> Sign{cfgOn ? ' (default)' : ''}</label>
      <label className="check" title="git commit --no-verify"><input type="checkbox" checked={skip} onChange={e => { setSkip(e.target.checked); setCommitOpts({ noVerify: e.target.checked }) }} /> Skip hooks</label>
      <button className="ft-btn ft-sm" onClick={() => setHelp(true)} title="Templates, conventional commit, emoji, snippets">✎ Message</button>
      {help && <MessageHelper path={path} msg={msg} setMsg={setMsg} onClose={() => setHelp(false)} />}
    </div>
  )
}
