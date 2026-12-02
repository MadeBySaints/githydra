import { useCallback, useEffect, useState } from 'react'
import { setup, type Sparse } from './api_setup'
import { useUi } from './ui'

/** Check out only some folders of a large repository (git sparse-checkout, cone mode). */
export function SparsePanel({ path, onChanged }: { path: string; onChanged: () => void }) {
  const { confirm, toast } = useUi()
  const [data, setData] = useState<Sparse | null>(null)
  const [chosen, setChosen] = useState<string[]>([])
  const [extra, setExtra] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => setup.sparse(path).then(s => { setData(s); setChosen(s.enabled ? s.included : s.folders) }).catch(x => toast(String(x), 'err')), [path, toast])
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <div className="faint">Loading…</div>
  const all = [...new Set([...data.folders, ...chosen])].sort()
  const run = async (folders?: string[]) => {
    setBusy(true)
    try { await setup.setSparse(path, folders); toast(folders ? 'Sparse checkout applied' : 'Full checkout restored') } catch (x) { toast(String(x), 'err') }
    await load(); setBusy(false); onChanged()
  }
  const apply = async () => {
    if (await confirm(`Keep only ${chosen.length} folder${chosen.length === 1 ? '' : 's'} (and the files in the root) in the working copy? Other tracked folders are removed from disk but stay in git.`, 'Apply')) run(chosen)
  }
  const add = () => { const f = extra.trim().replace(/^\/+|\/+$/g, ''); if (f) setChosen(c => [...new Set([...c, f])]); setExtra('') }
  return (
    <div>
      <p className="faint">{data.enabled ? 'Sparse checkout is on.' : 'This is a full checkout.'}</p>
      <div className="setup-folders">{all.map(f => (
        <label key={f} className="check"><input type="checkbox" checked={chosen.includes(f)} onChange={e => setChosen(c => e.target.checked ? [...c, f] : c.filter(x => x !== f))} /> {f}/</label>
      ))}</div>
      {all.length === 0 && <div className="faint">No folders in the current commit.</div>}
      <label className="ft-field"><span>Add a nested folder</span><input value={extra} placeholder="src/server" onChange={e => setExtra(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()} /></label>
      <div className="row">
        {data.enabled && <button className="tab" disabled={busy} onClick={() => run()}>Restore full checkout</button>}
        <button className="tab" disabled={busy || chosen.length === 0} onClick={apply}>{busy ? 'Working…' : 'Apply sparse checkout'}</button>
      </div>
    </div>
  )
}
