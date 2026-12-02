import { useState } from 'react'
import { IdentityPanel } from './SetupIdentity'
import { SshPanel } from './SetupSsh'
import { SparsePanel } from './SetupSparse'
import { Modal } from './ui'

export const SETUP_TABS = [['identity', 'Identity'], ['ssh', 'SSH keys'], ['sparse', 'Sparse checkout']] as const
export type SetupTab = (typeof SETUP_TABS)[number][0]

export function SetupDialog({ path, initial, onClose, onChanged }: { path: string; initial: SetupTab; onClose: () => void; onChanged: () => void }) {
  const [tab, setTab] = useState<SetupTab>(initial)
  return (
    <Modal title="Repository setup" wide onClose={onClose}>
      <div className="seg">{SETUP_TABS.map(([id, label]) => <button key={id} className={'tab' + (tab === id ? ' active' : '')} onClick={() => setTab(id)}>{label}</button>)}</div>
      {tab === 'identity' && <IdentityPanel path={path} onChanged={onChanged} />}
      {tab === 'ssh' && <SshPanel />}
      {tab === 'sparse' && <SparsePanel path={path} onChanged={onChanged} />}
    </Modal>
  )
}
