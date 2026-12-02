import { useEffect, useState } from 'react'
import { fx, type NoteEntry, type Signature, type Signing } from './api_features'
import { useUi } from './ui'
import { useAct, type PanelProps } from './ToolsUtil'

const SIG: Record<string, [string, string]> = {
  G: ['Verified', 'good'], U: ['Signed (untrusted key)', 'warn'], X: ['Signed (expired)', 'warn'], Y: ['Signed (expired key)', 'warn'],
  R: ['Revoked key', 'bad'], B: ['Bad signature', 'bad'], E: ['Signed (cannot verify)', 'warn'],
}

/** Shows the git %G? verification result for a commit; nothing for unsigned commits. */
export function SignatureBadge({ path, sha }: { path: string; sha: string }) {
  const [s, setS] = useState<Signature | null>(null)
  useEffect(() => { setS(null); fx.signature(path, sha).then(setS).catch(() => {}) }, [path, sha])
  if (!s || s.status === 'N') return null
  const [label, kind] = SIG[s.status] ?? [`Signature ${s.status}`, 'warn']
  return <div className={'ft-sig ' + kind} title={`${s.signer} ${s.key}`.trim()}>{kind === 'good' ? '✔' : kind === 'bad' ? '✖' : '!'} {label}{s.signer ? ` · ${s.signer}` : ''}</div>
}

/** Note attached to one commit, editable inline in the commit detail pane. */
export function CommitNote({ path, sha }: { path: string; sha: string }) {
  const { toast, confirm } = useUi()
  const [note, setNote] = useState<string | null>(null)
  const [edit, setEdit] = useState<string | null>(null)
  useEffect(() => { setEdit(null); fx.noteGet(path, sha).then(setNote).catch(() => setNote(null)) }, [path, sha])
  const save = async () => {
    try { if (edit && edit.trim()) { await fx.noteSet(path, sha, edit); setNote(edit.trimEnd()) } setEdit(null) } catch (x) { toast(String(x), 'err') }
  }
  if (edit !== null) return (
    <div className="ft-note"><textarea rows={3} autoFocus value={edit} onChange={e => setEdit(e.target.value)} />
      <div className="ft-row"><button className="ft-btn ft-sm" onClick={save}>Save note</button><button className="ft-btn ft-sm" onClick={() => setEdit(null)}>Cancel</button></div></div>
  )
  return note === null
    ? <button className="link ft-addnote" onClick={() => setEdit('')}>+ Add note</button>
    : <div className="ft-note"><div className="faint">Note</div><pre className="body">{note}</pre>
      <div className="ft-row"><button className="link" onClick={() => setEdit(note)}>Edit</button>
        <button className="link" onClick={async () => { if (await confirm('Delete this note?', 'Delete')) { try { await fx.noteDelete(path, sha); setNote(null) } catch (x) { toast(String(x), 'err') } } }}>Delete</button></div></div>
}

export function NotesPanel({ path, onChanged }: PanelProps) {
  const act = useAct(onChanged)
  const { ask, confirm } = useUi()
  const [list, setList] = useState<NoteEntry[]>([])
  const load = () => fx.notes(path).then(setList).catch(() => {})
  useEffect(() => { load() }, [path]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="ft-panel">
      <h4>Git notes</h4>
      <div className="ft-row"><span className="faint">Notes are stored in refs/notes/commits. Select a commit to add one, or add by sha here.</span><span className="ft-sp" />
        <button className="ft-btn" onClick={async () => {
          const sha = await ask('Commit sha, branch or tag'); if (!sha) return
          const text = await ask('Note text'); if (!text) return
          if (await act('Add note', () => fx.noteSet(path, sha, text))) load()
        }}>Add note…</button></div>
      {list.length === 0 && <div className="faint">No notes in this repository.</div>}
      {list.map(n => (
        <div key={n.sha} className="ft-block ft-item"><div className="ft-row"><code>{n.sha.slice(0, 10)}</code><span className="ft-sp" />
          <button className="ft-btn" onClick={async () => { const t = await ask('Edit note', { initial: n.note }); if (t && await act('Edit note', () => fx.noteSet(path, n.sha, t))) load() }}>Edit</button>
          <button className="ft-btn bad" onClick={async () => { if (await confirm('Delete this note?', 'Delete') && await act('Delete note', () => fx.noteDelete(path, n.sha))) load() }}>Delete</button></div>
          <pre className="ft-pre">{n.note}</pre></div>
      ))}
    </div>
  )
}

export function PatchesPanel({ path, onChanged }: PanelProps) {
  const act = useAct(onChanged)
  const { ask } = useUi()
  const [three, setThree] = useState(true)
  const [text, setText] = useState('')
  const create = async (sha: string | null, staged: boolean) => {
    const dest = await fx.savePatchFile(staged ? 'staged.patch' : `${(sha ?? 'HEAD').slice(0, 10)}.patch`)
    if (dest) act('Create patch', () => fx.patchSave(path, sha, staged, dest))
  }
  const applyFile = async (mode: 'check' | 'apply' | 'am') => {
    const f = await fx.pickPatchFile()
    if (f) act(mode === 'check' ? 'Check patch' : mode === 'am' ? 'Apply as commit' : 'Apply patch', () => fx.patchApply(path, f, mode, three))
  }
  return (
    <div className="ft-panel">
      <h4>Create a patch</h4>
      <div className="ft-row">
        <button className="ft-btn" onClick={async () => { const s = await ask('Commit to export', { initial: 'HEAD' }); if (s) create(s, false) }}>From commit…</button>
        <button className="ft-btn" onClick={() => create(null, true)}>From staged changes…</button>
      </div>
      <h4>Apply a patch file</h4>
      <label className="check"><input type="checkbox" checked={three} onChange={e => setThree(e.target.checked)} /> Use 3-way merge when needed</label>
      <div className="ft-row">
        <button className="ft-btn" onClick={() => applyFile('check')}>Check…</button>
        <button className="ft-btn" onClick={() => applyFile('apply')}>Apply to working tree…</button>
        <button className="ft-btn" onClick={() => applyFile('am')} title="git am: keeps the author and message">Apply as commit (am)…</button>
      </div>
      <h4>Or paste a diff</h4>
      <textarea className="ft-code" rows={6} spellCheck={false} placeholder="diff --git a/…" value={text} onChange={e => setText(e.target.value)} />
      <div className="ft-row">
        <button className="ft-btn" disabled={!text.trim()} onClick={() => act('Check patch', () => fx.patchApplyText(path, text.endsWith('\n') ? text : text + '\n', true))}>Check</button>
        <button className="ft-btn" disabled={!text.trim()} onClick={() => act('Apply patch', () => fx.patchApplyText(path, text.endsWith('\n') ? text : text + '\n', false))}>Apply</button>
      </div>
    </div>
  )
}

const empty: Signing = { format: '', key: '', gpgsign: false, program: '' }

export function SigningPanel({ path, onChanged }: PanelProps) {
  const act = useAct(onChanged)
  const [scope, setScope] = useState<'local' | 'global'>('local')
  const [cfg, setCfg] = useState<Signing>(empty)
  useEffect(() => { fx.signingGet(path, scope).then(setCfg).catch(() => setCfg(empty)) }, [path, scope])
  return (
    <div className="ft-panel">
      <h4>Commit signing</h4>
      <div className="ft-row">
        <label className="check"><input type="radio" checked={scope === 'local'} onChange={() => setScope('local')} /> This repository</label>
        <label className="check"><input type="radio" checked={scope === 'global'} onChange={() => setScope('global')} /> Global (all repositories)</label>
      </div>
      <div className="ft-grid">
        <label className="ft-field"><span>Format (gpg.format)</span>
          <select value={cfg.format} onChange={e => setCfg({ ...cfg, format: e.target.value })}>
            <option value="">default (openpgp)</option><option value="openpgp">openpgp (GPG)</option><option value="ssh">ssh</option><option value="x509">x509</option></select></label>
        <label className="ft-field"><span>Signing key (user.signingkey)</span><input placeholder={cfg.format === 'ssh' ? '~/.ssh/id_ed25519.pub' : 'GPG key id'} value={cfg.key} onChange={e => setCfg({ ...cfg, key: e.target.value })} /></label>
        <label className="ft-field"><span>Program (optional)</span><input placeholder={cfg.format === 'ssh' ? 'ssh-keygen' : 'gpg'} value={cfg.program} onChange={e => setCfg({ ...cfg, program: e.target.value })} /></label>
      </div>
      <label className="check"><input type="checkbox" checked={cfg.gpgsign} onChange={e => setCfg({ ...cfg, gpgsign: e.target.checked })} /> Sign all commits by default (commit.gpgsign)</label>
      <div><button className="ft-btn" onClick={() => act('Save signing settings', async () => { await fx.signingSet(path, scope, cfg); return 'Saved' })}>Save</button></div>
      <p className="faint">Commit detail shows a verification badge for signed commits. SSH verification needs <code>gpg.ssh.allowedSignersFile</code>.</p>
    </div>
  )
}
