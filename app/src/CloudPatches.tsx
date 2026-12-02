import { useCallback, useEffect, useState } from 'react'
import { ago } from './api'
import { cloud, type CloudFile } from './api_cloud'
import { share } from './api_share'
import { fileSize } from './cloudstore'
import { DiffView } from './Diff'
import { useUi } from './ui'

/** Patches shared through the cloud folder: save yours, look at others, apply them. */
export function CloudPatches({ path, root, changed, onChanged }: { path: string; root: string; changed: number; onChanged: () => void }) {
  const { ask, confirm, toast } = useUi()
  const [list, setList] = useState<CloudFile[]>([])
  const [view, setView] = useState<{ name: string; text: string } | null>(null)
  const load = useCallback(() => cloud.list(root, 'patches').then(setList).catch(x => toast(String(x), 'err')), [root, toast])
  useEffect(() => { load() }, [root]) // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    if (!(await confirm(`Copy the full content of your ${changed} changed file${changed === 1 ? '' : 's'} (including new files that are not ignored) into the cloud folder? Anyone who can open that folder can read it.`, 'Continue'))) return
    const label = await ask('Short label (optional)', { ok: 'Save patch' })
    try { toast(`Saved ${await cloud.savePatch(path, root, label ?? '')}`) } catch (x) { toast(String(x), 'err') }
    load()
  }
  const open = (name: string) => cloud.readPatch(root, name).then(text => setView({ name, text }), x => toast(String(x), 'err'))
  const apply = async (text: string, name: string) => {
    if (!(await confirm(`Apply ${name} to your working tree? Only apply patches from people you trust.`, 'Apply'))) return
    try { toast(await share.apply(path, text, false)) } catch (x) { toast(String(x), 'err') }
    onChanged()
  }
  const remove = async (name: string) => {
    if (!(await confirm(`Delete ${name} from the cloud folder? It disappears for everyone who syncs it.`, 'Delete'))) return
    try { await cloud.remove(root, 'patches', name) } catch (x) { toast(String(x), 'err') }
    load()
  }
  if (view) return (
    <div className="cloud-view">
      <DiffView title={view.name} text={view.text} mode="commit" onClose={() => setView(null)} extra={<button className="link" onClick={() => apply(view.text, view.name)}>Apply…</button>} />
    </div>
  )
  return (
    <div>
      <div className="row" style={{ justifyContent: 'flex-start' }}>
        <button className="tab" disabled={!changed} onClick={save}>Save my uncommitted changes…</button>
        <button className="link" onClick={load}>Refresh</button>
      </div>
      {list.length === 0 && <div className="faint">No patches in the cloud folder yet.</div>}
      {list.map(f => (
        <div key={f.name} className="more-row"><span className="grow ellipsis" title={f.name}>{f.name}</span><span className="faint">{fileSize(f.size)} · {ago(f.modified)}</span>
          <button className="link" onClick={() => open(f.name)}>View / apply</button><button className="link" onClick={() => remove(f.name)}>Delete</button></div>
      ))}
    </div>
  )
}
