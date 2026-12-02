import { useEffect, useState } from 'react'
import { api } from './api'
import { cloud, type CloudFolder } from './api_cloud'
import { getRoot, setRoot } from './cloudstore'
import { useUi } from './ui'

/** Choose (or turn off) the synced folder used for cloud sharing and backups. */
export function CloudFolderPicker({ onChange }: { onChange?: (root: string) => void }) {
  const { toast } = useUi()
  const [root, set] = useState(getRoot)
  const [found, setFound] = useState<CloudFolder[]>([])
  useEffect(() => { cloud.detect().then(setFound).catch(x => toast(String(x), 'err')) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const use = (p: string) => { setRoot(p); set(p); onChange?.(p) }
  return (
    <div>
      <p className="faint">Optional. Pick a folder that your own Google Drive, OneDrive, Dropbox, iCloud Drive or Nextcloud app keeps in sync. Githydra writes into a “Githydra” subfolder; your sync app does the uploading. No sign-in, and nothing happens until you choose a folder.</p>
      <div>{root ? <>Using <code>{root}</code> <button className="link" onClick={() => use('')}>Turn off</button></> : <span className="faint">Cloud features are off.</span>}</div>
      {found.map(f => (
        <div key={f.path} className="more-row"><b>{f.service}</b><code className="ellipsis" title={f.path}>{f.path}</code>
          <button className="link" disabled={f.path === root} onClick={() => use(f.path)}>{f.path === root ? 'In use' : 'Use'}</button></div>
      ))}
      <div className="row" style={{ justifyContent: 'flex-start' }}>
        <button className="tab" onClick={async () => { const p = await api.pickFolder('Choose a synced folder'); if (p) use(p) }}>Choose another folder…</button>
      </div>
    </div>
  )
}
