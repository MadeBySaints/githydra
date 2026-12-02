import { useEffect, useState } from 'react'
import { mcpApi, type McpTool } from './api_mcp'
import { useUi } from './ui'

const q = (s: string) => (/\s/.test(s) ? `"${s}"` : s)

type Client = { id: string; name: string; where: string; text: (exe: string) => string }
const entry = (exe: string) => ({ command: exe, args: ['mcp'] })
const CLIENTS: Client[] = [
  { id: 'claude-code', name: 'Claude Code', where: 'Run in a terminal', text: exe => `claude mcp add githydra -- ${q(exe)} mcp` },
  { id: 'claude-desktop', name: 'Claude Desktop', where: 'claude_desktop_config.json (Settings > Developer > Edit Config)', text: exe => JSON.stringify({ mcpServers: { githydra: entry(exe) } }, null, 2) },
  { id: 'cursor', name: 'Cursor', where: '~/.cursor/mcp.json (or .cursor/mcp.json in a project)', text: exe => JSON.stringify({ mcpServers: { githydra: entry(exe) } }, null, 2) },
  { id: 'vscode', name: 'VS Code (Copilot)', where: '.vscode/mcp.json, or the user mcp.json (MCP: Open User Configuration)', text: exe => JSON.stringify({ servers: { githydra: { type: 'stdio', ...entry(exe) } } }, null, 2) },
  { id: 'codex', name: 'Codex CLI', where: '~/.codex/config.toml', text: exe => `[mcp_servers.githydra]\ncommand = '${exe}'\nargs = ["mcp"]` },
  { id: 'gemini', name: 'Gemini CLI', where: '~/.gemini/settings.json', text: exe => JSON.stringify({ mcpServers: { githydra: entry(exe) } }, null, 2) },
]

/** Integrations > AI agents (MCP): the server command, per-client setup snippets (copy only), the tool list. */
export function McpPanel() {
  const { toast } = useUi()
  const [exe, setExe] = useState('githydra')
  const [tools, setTools] = useState<McpTool[]>([])
  const [client, setClient] = useState(CLIENTS[0].id)

  useEffect(() => {
    mcpApi.exePath().then(setExe).catch(() => {})
    mcpApi.tools().then(setTools).catch(() => {})
  }, [])

  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast('Copied') } catch { toast('Copy failed. Select the text and copy it by hand.', 'err') }
  }
  const cur = CLIENTS.find(c => c.id === client) ?? CLIENTS[0]
  const snippet = cur.text(exe)
  const cmd = `${q(exe)} mcp`

  return (
    <div className="mcp-panel">
      <p className="faint">Let AI agents use Githydra&apos;s git engine over MCP (stdio). Githydra never edits other apps&apos; config files: copy a snippet into the client yourself.</p>
      <div className="faint">Server command</div>
      <div className="mcp-row"><code className="mcp-code">{cmd}</code><button className="tab" onClick={() => copy(cmd)}>Copy</button></div>
      <div className="seg mcp-seg">{CLIENTS.map(c => <button key={c.id} className={'tab' + (c.id === client ? ' active' : '')} onClick={() => setClient(c.id)}>{c.name}</button>)}</div>
      <div className="faint">{cur.where}</div>
      <pre className="mcp-code mcp-snippet">{snippet}</pre>
      <button className="tab" onClick={() => copy(snippet)}>Copy {cur.name} setup</button>
      <div className="faint mcp-h">Tools ({tools.length})</div>
      <div className="mcp-tools">
        {tools.map(t => (
          <div key={t.name} className="mcp-tool"><code>{t.name}</code><span className={'hx-state ' + (t.read_only ? 'hx-open' : '')}>{t.read_only ? 'read-only' : 'changes repo'}</span><span className="faint">{t.description}</span></div>
        ))}
      </div>
      <p className="faint">Safety: every tool takes an explicit repository path. There is no force push, hard reset, branch delete or discard tool. Agents can still stage, commit, create branches, check out, fetch and pull, so use a client that asks before running write tools.</p>
    </div>
  )
}
