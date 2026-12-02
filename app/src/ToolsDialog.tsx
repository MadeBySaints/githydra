import { useState } from 'react'
import { Modal } from './ui'
import { BisectPanel, FlowPanel } from './ToolsFlow'
import { CleanPanel, HooksPanel, IgnorePanel } from './ToolsFiles'
import { ItemsPanel } from './ToolsMsg'
import { NotesPanel, PatchesPanel, SigningPanel } from './ToolsGit'

export const TOOL_TABS = ['gitflow', 'bisect', 'hooks', 'clean', 'ignore', 'templates', 'snippets', 'notes', 'patches', 'signing'] as const
export type ToolTab = (typeof TOOL_TABS)[number]

export function ToolsDialog({ path, initial = 'gitflow', onClose, onChanged }: { path: string; initial?: ToolTab; onClose: () => void; onChanged: () => void }) {
  const [tab, setTab] = useState<ToolTab>(initial)
  const p = { path, onChanged }
  return (
    <Modal title="Tools" onClose={onClose} wide>
      <div className="ft-tabs">{TOOL_TABS.map(t => <button key={t} className={'ft-tab' + (tab === t ? ' active' : '')} onClick={() => setTab(t)}>{t}</button>)}</div>
      <div className="ft-body">
        {tab === 'gitflow' && <FlowPanel {...p} />}
        {tab === 'bisect' && <BisectPanel {...p} />}
        {tab === 'hooks' && <HooksPanel {...p} />}
        {tab === 'clean' && <CleanPanel {...p} />}
        {tab === 'ignore' && <IgnorePanel {...p} />}
        {tab === 'templates' && <ItemsPanel kind="templates" />}
        {tab === 'snippets' && <ItemsPanel kind="snippets" />}
        {tab === 'notes' && <NotesPanel {...p} />}
        {tab === 'patches' && <PatchesPanel {...p} />}
        {tab === 'signing' && <SigningPanel {...p} />}
      </div>
    </Modal>
  )
}
