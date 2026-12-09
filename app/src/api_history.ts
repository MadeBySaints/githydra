import { invoke } from '@tauri-apps/api/core'
import type { CommitRow } from './api'

export type SearchMode = 'message' | 'author' | 'file' | 'content'

type DiffFile = { path: string; additions: number; deletions: number }
export type Comparison = { only_a: CommitRow[]; only_b: CommitRow[]; files: DiffFile[] }

const c = <T,>(cmd: string, args: Record<string, unknown> = {}) => invoke<T>(cmd, args)

export const hist = {
  search: (path: string, query: string, mode: SearchMode, opts: { regex?: boolean; filter?: string } = {}) =>
    c<CommitRow[]>('search_history', { path, query, mode, regex: opts.regex, filter: opts.filter }),
  compare: (path: string, a: string, b: string) => c<Comparison>('compare', { path, a, b }),
  rebaseRange: (path: string, base: string) => c<CommitRow[]>('rebase_range', { path, base }),
  applyCommits: (path: string, shas: string[], revert: boolean) => c<string>('apply_commits', { path, shas, revert }),
  restoreFile: (path: string, sha: string, file: string, before: boolean) => c<void>('restore_file', { path, sha, file, before }),
  compareFile: (path: string, a: string, b: string, file: string) => c<string>('compare_file', { path, a, b, file }),
}
