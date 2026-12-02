import { useState } from 'react'
import { CloudBackups } from './CloudBackups'
import { CloudFolderPicker } from './CloudFolderPicker'
import { CloudPatches } from './CloudPatches'
import { getRoot } from './cloudstore'
import { Modal } from './ui'

type Tab = 'patches' | 'backups' | 'folder'

export function CloudDialog({ path, changed, onClose, onChanged }: { path: string; changed: number; onClose: () => void; onChanged: () => void }) {
  const [root, setRoot] = useState(getRoot)
  const [tab, setTab] = useState<Tab>(root ? 'patches' : 'folder')
  const tabs: [Tab, string][] = [['patches', 'Patches'], ['backups', 'Backups'], ['folder', 'Folder']]
  return (
    <Modal title="Your cloud" wide onClose={onClose}>
      <div className="seg">{tabs.map(([id, label]) => <button key={id} className={'tab' + (tab === id ? ' active' : '')} disabled={!root && id !== 'folder'} onClick={() => setTab(id)}>{label}</button>)}</div>
      {tab === 'folder' && <CloudFolderPicker onChange={setRoot} />}
      {tab === 'patches' && root && <CloudPatches path={path} root={root} changed={changed} onChanged={onChanged} />}
      {tab === 'backups' && root && <CloudBackups path={path} root={root} />}
    </Modal>
  )
}
