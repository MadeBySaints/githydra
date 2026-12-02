import { useCallback, useEffect, useState } from 'react'
import { rm, type Remote } from './api_remotes'
import { Modal, useUi } from './ui'

/** Add, rename, re-point or remove remotes. */
export function RemotesDialog({ path, onClose, onChanged }: { path: string; onClose: () => void; onChanged: () => void }) {
  const { ask, confirm, toast } = useUi()
  const [list, setList] = useState<Remote[]>([])
  const load = useCallback(() => rm.list(path).then(setList).catch(x => toast(String(x), 'err')), [path, toast])
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (fn: () => Promise<unknown>) => {
    try { await fn() } catch (x) { toast(String(x), 'err') }
    await load(); onChanged()
  }
  const add = async () => {
    const name = await ask('Remote name', { initial: list.length ? '' : 'origin' })
    const url = name && await ask('Remote URL', { placeholder: 'https://host/owner/repo.git' })
    if (name && url) run(() => rm.add(path, name, url))
  }
  const rename = async (r: Remote) => { const n = await ask('Rename remote', { initial: r.name }); if (n && n !== r.name) run(() => rm.rename(path, r.name, n)) }
  const edit = async (r: Remote) => { const u = await ask(`URL for ${r.name}`, { initial: r.url }); if (u && u !== r.url) run(() => rm.setUrl(path, r.name, u)) }
  const remove = async (r: Remote) => {
    if (await confirm(`Remove remote ${r.name}? Its remote-tracking branches disappear locally; nothing changes on the server.`, 'Remove')) run(() => rm.remove(path, r.name))
  }
  return (
    <Modal title="Remotes" wide onClose={onClose}>
      {list.length === 0 && <div className="faint">No remotes yet.</div>}
      {list.map(r => (
        <div key={r.name} className="more-row">
          <b>{r.name}</b><code className="ellipsis" title={r.url}>{r.url}</code>
          <button className="link" onClick={() => edit(r)}>Edit URL</button>
          <button className="link" onClick={() => rename(r)}>Rename</button>
          <button className="link" onClick={() => remove(r)}>Remove</button>
        </div>
      ))}
      <div className="row"><button className="tab" onClick={add}>＋ Add remote</button></div>
    </Modal>
  )
}
