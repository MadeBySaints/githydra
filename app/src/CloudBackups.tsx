import { useCallback, useEffect, useState } from 'react'
import { ago, api } from './api'
import { cloud, type CloudFile } from './api_cloud'
import { fileSize } from './cloudstore'
import { useUi } from './ui'

/** One-file backups of the whole repository (all branches and tags) in the cloud folder. */
export function CloudBackups({ path, root }: { path: string; root: string }) {
  const { ask, confirm, toast } = useUi()
  const [list, setList] = useState<CloudFile[]>([])
  const [busy, setBusy] = useState('')
  const load = useCallback(() => cloud.list(root, 'backups').then(setList).catch(x => toast(String(x), 'err')), [root, toast])
  useEffect(() => { load() }, [root]) // eslint-disable-line react-hooks/exhaustive-deps
  const backup = async () => {
    if (!(await confirm('Write a backup of this repository, with its whole history, into the cloud folder? Anyone who can open that folder can read it.', 'Back up'))) return
    setBusy('Backing up…')
    try { toast(`Saved ${await cloud.backup(path, root)}`) } catch (x) { toast(String(x), 'err') }
    setBusy(''); load()
  }
  const restore = async (name: string) => {
    const parent = await api.pickFolder('Restore into which folder?')
    if (!parent) return
    const folder = await ask('Name of the new folder', { initial: name.replace(/-\d+\.bundle$/, '') + '-restored', ok: 'Restore' })
    if (!folder) return
    setBusy('Restoring…')
    try { toast(`Restored to ${await cloud.restore(root, name, `${parent.replace(/[\\/]+$/, '')}/${folder}`)}. Use ＋ Open to open it.`) } catch (x) { toast(String(x), 'err') }
    setBusy('')
  }
  const remove = async (name: string) => {
    if (!(await confirm(`Delete the backup ${name}?`, 'Delete'))) return
    try { await cloud.remove(root, 'backups', name) } catch (x) { toast(String(x), 'err') }
    load()
  }
  return (
    <div>
      <p className="faint">Includes all committed branches and tags. Uncommitted changes and stashes are not included (save those as a patch).</p>
      <div className="row" style={{ justifyContent: 'flex-start' }}>
        <button className="tab" disabled={!!busy} onClick={backup}>{busy || 'Back up this repository'}</button>
        <button className="link" onClick={load}>Refresh</button>
      </div>
      {list.length === 0 && <div className="faint">No backups yet.</div>}
      {list.map(f => (
        <div key={f.name} className="more-row"><span className="grow ellipsis" title={f.name}>{f.name}</span><span className="faint">{fileSize(f.size)} · {ago(f.modified)}</span>
          <button className="link" disabled={!!busy} onClick={() => restore(f.name)}>Restore…</button><button className="link" onClick={() => remove(f.name)}>Delete</button></div>
      ))}
    </div>
  )
}
