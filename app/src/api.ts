import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'

export type Branch = { name: string; current: boolean; upstream: string | null; ahead: number; behind: number }
export type RepoInfo = { path: string; name: string; head: string | null; detached: boolean; local: Branch[]; remotes: string[]; tags: string[]; stashes: string[] }
export type RefLabel = { name: string; kind: 'branch' | 'remote' | 'tag'; head: boolean }
export type CommitRow = {
  id: string; short: string; summary: string; author: string; time: number; refs: RefLabel[]
  lane: number; pass: number[]; merge_in: number[]; from_above: boolean; to_parents: number[]
}
export type FileChange = { path: string; staged: string | null; unstaged: string | null }

export const inTauri = () => '__TAURI_INTERNALS__' in window

export const api = {
  openRepo: (path: string) => invoke<RepoInfo>('open_repo', { path }),
  log: (path: string, limit = 2000) => invoke<CommitRow[]>('commit_log', { path, limit }),
  status: (path: string) => invoke<FileChange[]>('status', { path }),
  stage: (path: string, files: string[]) => invoke<void>('stage', { path, files }),
  unstage: (path: string, files: string[]) => invoke<void>('unstage', { path, files }),
  commit: (path: string, message: string) => invoke<string>('commit', { path, message }),
  diff: (path: string, file: string, staged: boolean) => invoke<string>('diff_file', { path, file, staged }),
  pickFolder: async () => {
    const r = await open({ directory: true, multiple: false, title: 'Open a Git repository' })
    return typeof r === 'string' ? r : null
  },
}

export function ago(sec: number): string {
  const s = Math.max(0, Date.now() / 1000 - sec)
  if (s < 60) return 'just now'
  const units: [number, string][] = [[31536000, 'y'], [2592000, 'mo'], [604800, 'w'], [86400, 'd'], [3600, 'h'], [60, 'm']]
  for (const [n, u] of units) if (s >= n) return `${Math.floor(s / n)}${u} ago`
  return 'just now'
}
