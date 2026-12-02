import { useCallback, useEffect, useState } from 'react'
import { ago } from './api'
import { agents, type AgentTree } from './api_agents'
import { openInDefaultEditor } from './api_editors'
import { agentState } from './agentlogic'
import { Modal, useUi } from './ui'

/** One card per worktree: what changed there and whether Claude Code is working in it. */
export function AgentsDialog({ path, onTerminal, onClose, onChanged }: { path: string; onTerminal: (dir: string, title: string) => void; onClose: () => void; onChanged: () => void }) {
  const { ask, toast } = useUi()
  const [list, setList] = useState<AgentTree[] | null>(null)
  const load = useCallback(() => agents.trees(path).then(setList).catch(x => toast(String(x), 'err')), [path, toast])
  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t) }, [path]) // eslint-disable-line react-hooks/exhaustive-deps
  const add = async () => {
    const b = await ask('New branch for the task', { placeholder: 'task/fix-login', ok: 'Create worktree' })
    if (!b) return
    try { toast(`Worktree created at ${await agents.newWorktree(path, b)}`) } catch (x) { toast(String(x), 'err') }
    load(); onChanged()
  }
  return (
    <Modal title="Agents and worktrees" wide onClose={onClose}>
      <p className="faint">Give each agent its own worktree so they do not step on each other. Activity is shown for Claude Code, judged only by when its session files last changed.</p>
      {!list && <div className="faint">Loading…</div>}
      {list?.map(w => {
        const s = agentState(w.claude_idle)
        return (
          <div key={w.path} className="agent-card">
            <div className="agent-top"><b>{w.branch || '(detached)'}</b><span className={'agent-state ' + s.kind}>{s.label}</span></div>
            <div className="faint ellipsis" title={w.path}>{w.path}</div>
            <div>{w.changed ? `${w.changed} uncommitted file${w.changed === 1 ? '' : 's'}` : 'Clean'}{w.last_time > 0 && <span className="faint"> · {w.last_summary} ({ago(w.last_time)})</span>}</div>
            <div>
              <button className="link" onClick={() => { onTerminal(w.path, w.branch || 'worktree'); onClose() }}>Terminal here</button>
              <button className="link" onClick={() => openInDefaultEditor(w.path).catch(x => toast(String(x), 'err'))}>Open in editor</button>
              <button className="link" onClick={() => navigator.clipboard.writeText(w.path).then(() => toast('Copied the folder path'))}>Copy path</button>
            </div>
          </div>
        )
      })}
      <div className="row"><button className="tab" onClick={add}>＋ New worktree for a task</button></div>
    </Modal>
  )
}
