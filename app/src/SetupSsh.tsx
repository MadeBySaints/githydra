import { useCallback, useEffect, useState } from 'react'
import { hx } from './api_hosting'
import { setup, type SshKey } from './api_setup'
import { useUi } from './ui'

const PAGES = [['GitHub', 'https://github.com/settings/ssh/new'], ['GitLab', 'https://gitlab.com/-/user_settings/ssh_keys']] as const

/** List and create SSH keys. Only public keys are ever read or shown. */
export function SshPanel() {
  const { toast } = useUi()
  const [keys, setKeys] = useState<SshKey[]>([])
  const [name, setName] = useState('id_ed25519_githydra')
  const [comment, setComment] = useState('')
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => setup.sshKeys().then(setKeys).catch(x => toast(String(x), 'err')), [toast])
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const make = async () => {
    setBusy(true)
    try { await setup.sshGenerate(name.trim(), comment.trim(), pass); setPass(''); toast('Key created in ~/.ssh. Copy the public key and add it to your host.') } catch (x) { toast(String(x), 'err') }
    setBusy(false); load()
  }
  const copy = (k: SshKey) => navigator.clipboard.writeText(k.public).then(() => toast(`Copied the public key ${k.name}`))
  return (
    <div>
      {keys.length === 0 && <div className="faint">No public keys in ~/.ssh yet.</div>}
      {keys.map(k => (
        <div key={k.path} className="more-row">
          <b>{k.name}</b><code className="ellipsis" title={k.public}>{k.public}</code>
          <button className="link" onClick={() => copy(k)}>Copy public key</button>
        </div>
      ))}
      <p className="faint">Add a copied key on your host: {PAGES.map(([n, url]) => <button key={n} className="link" onClick={() => hx.openUrl(url).catch(x => toast(String(x), 'err'))}>{n}</button>)} · for Forgejo or Gitea use Settings → SSH / GPG Keys.</p>
      <h4>New ed25519 key</h4>
      <label className="ft-field"><span>File name</span><input value={name} onChange={e => setName(e.target.value)} /></label>
      <label className="ft-field"><span>Comment</span><input value={comment} placeholder="you@example.com" onChange={e => setComment(e.target.value)} /></label>
      <label className="ft-field"><span>Passphrase (optional)</span><input type="password" autoComplete="new-password" value={pass} onChange={e => setPass(e.target.value)} /></label>
      <p className="faint">Keys with a custom file name need an entry in ~/.ssh/config before ssh uses them.</p>
      <div className="row"><button className="tab" disabled={busy || !name.trim()} onClick={make}>{busy ? 'Creating…' : 'Create key'}</button></div>
    </div>
  )
}
