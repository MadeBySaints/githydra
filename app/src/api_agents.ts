import { invoke } from '@tauri-apps/api/core'

export type AgentTree = { path: string; branch: string; changed: number; last_summary: string; last_time: number; claude_idle: number | null }

export const agents = {
  trees: (path: string) => invoke<AgentTree[]>('agent_trees', { path }),
  newWorktree: (path: string, branch: string) => invoke<string>('agent_worktree', { path, branch }),
}
