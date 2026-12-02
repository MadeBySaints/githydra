import { useCallback, useEffect, useState } from 'react'
import { setup, type Identity } from './api_setup'
import { loadProfiles, saveProfiles, upsert, type Profile } from './profiles'
import { useUi } from './ui'

/** Who you commit as, with saved profiles to switch between. */
export function IdentityPanel({ path, onChanged }: { path: string; onChanged: () => void }) {
  const { ask, confirm, toast } = useUi()
  const [id, setId] = useState<Identity | null>(null)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [profiles, setProfiles] = useState<Profile[]>(loadProfiles)
  const load = useCallback(async () => {
    try { const i = await setup.identity(path); setId(i); setName(i.local_name || i.global_name); setEmail(i.local_email || i.global_email) } catch (x) { toast(String(x), 'err') }
  }, [path, toast])
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const apply = async (scope: 'local' | 'global', n: string, e: string) => {
    if (scope === 'global' && !(await confirm(`Change your git identity for every repository on this computer to ${n} <${e}>?`, 'Change'))) return
    try { await setup.setIdentity(path, scope, n, e); toast('Identity updated') } catch (x) { toast(String(x), 'err') }
    await load(); onChanged()
  }
  const keep = (p: Profile[]) => { setProfiles(p); saveProfiles(p) }
  const saveAs = async () => { const label = await ask('Profile name', { placeholder: 'Work' }); if (label) keep(upsert(profiles, { label, name: name.trim(), email: email.trim() })) }
  const filled = !!name.trim() && !!email.trim()
  return (
    <div>
      {id && <p className="faint">This repository uses <b>{id.local_name || id.global_name || 'no name'}</b> &lt;{id.local_email || id.global_email || 'no email'}&gt; ({id.local_name || id.local_email ? 'set for this repository' : 'your global setting'}).</p>}
      <label className="ft-field"><span>Name</span><input value={name} onChange={e => setName(e.target.value)} /></label>
      <label className="ft-field"><span>Email</span><input value={email} onChange={e => setEmail(e.target.value)} /></label>
      <div className="row">
        {id && (id.local_name || id.local_email) && <button className="tab" onClick={() => apply('local', '', '')}>Remove repository override</button>}
        <button className="tab" disabled={!filled} onClick={saveAs}>Save as profile…</button>
        <button className="tab" disabled={!filled} onClick={() => apply('global', name, email)}>Use everywhere…</button>
        <button className="tab" disabled={!filled} onClick={() => apply('local', name, email)}>Use for this repository</button>
      </div>
      <h4>Profiles</h4>
      {profiles.length === 0 && <div className="faint">Save a profile to switch identities in one click.</div>}
      {profiles.map(p => (
        <div key={p.label} className="more-row">
          <b>{p.label}</b><span className="grow ellipsis">{p.name} &lt;{p.email}&gt;</span>
          <button className="link" onClick={() => apply('local', p.name, p.email)}>Use here</button>
          <button className="link" onClick={() => { setName(p.name); setEmail(p.email) }}>Edit</button>
          <button className="link" onClick={() => keep(profiles.filter(x => x.label !== p.label))}>Delete</button>
        </div>
      ))}
    </div>
  )
}
