import { useState } from 'react'
import { AccountsModal } from './Hosting'
import { AiPanel } from './IntegAi'
import { CloudFolderPicker } from './CloudFolderPicker'
import { CloudSettings } from './CloudSettings'
import { EditorsPanel } from './IntegEditors'
import { McpPanel } from './IntegMcp'
import { TrackersPanel } from './IntegTrackers'
import { Modal } from './ui'

type Tab = 'hosts' | 'trackers' | 'editors' | 'mcp' | 'ai' | 'cloud'
const TABS: { id: Tab; label: string }[] = [
  { id: 'hosts', label: 'Code hosts' }, { id: 'trackers', label: 'Issue trackers' }, { id: 'editors', label: 'Editors' },
  { id: 'mcp', label: 'AI agents (MCP)' }, { id: 'ai', label: 'AI assistant' }, { id: 'cloud', label: 'Cloud storage' },
]

/** GitKraken-style hub for everything the user connects: hosts, issue trackers, editors, AI agents. */
export function IntegrationsDialog({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('hosts')
  const [accounts, setAccounts] = useState(false)
  return (
    <Modal title="Integrations" wide onClose={onClose}>
      <div className="seg">{TABS.map(t => <button key={t.id} className={'tab' + (t.id === tab ? ' active' : '')} onClick={() => setTab(t.id)}>{t.label}</button>)}</div>
      {tab === 'hosts' && (
        <div>
          <p className="faint">GitHub, GitLab, Bitbucket, Azure DevOps and Forgejo / Gitea. Tokens stay in your OS keychain.</p>
          <button className="tab" onClick={() => setAccounts(true)}>Manage hosting accounts…</button>
          {accounts && <AccountsModal onClose={() => setAccounts(false)} />}
        </div>
      )}
      {tab === 'trackers' && <TrackersPanel />}
      {tab === 'editors' && <EditorsPanel />}
      {tab === 'mcp' && <McpPanel />}
      {tab === 'ai' && <AiPanel />}
      {tab === 'cloud' && <><CloudFolderPicker /><CloudSettings /></>}
    </Modal>
  )
}
