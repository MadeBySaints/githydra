import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'

export type Branch = { name: string; current: boolean; upstream: string | null; ahead: number; behind: number }
export type RepoInfo = {
  path: string; name: string; head: string | null; detached: boolean; local: Branch[]; remotes: string[]
  tags: string[]; stashes: string[]; state: 'none' | 'merge' | 'rebase' | 'cherry-pick' | 'revert'
}
export type RefLabel = { name: string; kind: 'branch' | 'remote' | 'tag'; head: boolean }
export type CommitRow = {
  id: string; short: string; summary: string; body?: string; author: string; time: number; refs: RefLabel[]
  lane: number; pass: number[]; merge_in: number[]; from_above: boolean; to_parents: number[]
  /** Full hashes of this commit's parents. Empty when the backend does not send them. */
  parents?: string[]
}
export type FileChange = { path: string; staged: string | null; unstaged: string | null }
export type CommitDetail = {
  id: string; message: string; author: string; email: string; time: number; parents: string[]
  files: { path: string; status: string; additions: number; deletions: number }[]
}
export type BlameLine = { sha: string; author: string; time: number; text: string }
export type HistoryEntry = { sha: string; author: string; time: number; summary: string }
export type RemoteRepo = { name: string; full_name: string; clone_url: string; private: boolean; description: string; updated: string }
export type Reflog = { old: string; new: string; message: string }
export type Submodule = { name: string; path: string; url: string }
export type Worktree = { path: string; branch: string }
export type TodoItem = { action: 'pick' | 'squash' | 'fixup' | 'drop'; sha: string }

export const inTauri = () => '__TAURI_INTERNALS__' in window
const c = <T,>(cmd: string, args: Record<string, unknown> = {}) => invoke<T>(cmd, args)

export const api = {
  openRepo: (path: string) => c<RepoInfo>('open_repo', { path }),
  log: (path: string, limit = 2000) => c<CommitRow[]>('commit_log', { path, limit }),
  status: (path: string) => c<FileChange[]>('status', { path }),
  stage: (path: string, files: string[]) => c<void>('stage', { path, files }),
  unstage: (path: string, files: string[]) => c<void>('unstage', { path, files }),
  commit: (path: string, message: string) => c<string>('commit', { path, message }),
  amend: (path: string, message?: string) => c<string>('amend', { path, message }),
  diff: (path: string, file: string, staged: boolean) => c<string>('diff_file', { path, file, staged }),
  discard: (path: string, files: string[]) => c<void>('discard', { path, files }),
  applyPatch: (path: string, patch: string, reverse: boolean) => c<void>('apply_patch', { path, patch, reverse }),

  checkout: (path: string, target: string) => c<string>('checkout', { path, target }),
  createBranch: (path: string, name: string, from: string | null, checkout: boolean) => c<string>('create_branch', { path, name, from, checkout }),
  deleteBranch: (path: string, name: string, force: boolean) => c<string>('delete_branch', { path, name, force }),
  renameBranch: (path: string, old: string, name: string) => c<string>('rename_branch', { path, old, new: name }),
  merge: (path: string, branch: string, opts: { squash?: boolean; ff?: 'only' | 'no'; strategy?: string } = {}) =>
    c<string>('merge', { path, branch, squash: opts.squash, ff: opts.ff, strategy: opts.strategy }),
  rebase: (path: string, onto: string) => c<string>('rebase', { path, onto }),
  rebaseInteractive: (path: string, base: string, todo: TodoItem[]) => c<string>('rebase_interactive', { path, base, todo }),
  opContinue: (path: string) => c<string>('op_continue', { path }),
  opAbort: (path: string) => c<string>('op_abort', { path }),
  opSkip: (path: string) => c<string>('op_skip', { path }),
  cherryPick: (path: string, sha: string) => c<string>('cherry_pick', { path, sha }),
  revert: (path: string, sha: string) => c<string>('revert_commit', { path, sha }),
  reset: (path: string, sha: string, mode: 'soft' | 'mixed' | 'hard' | 'keep') => c<string>('reset', { path, sha, mode }),
  stashPush: (path: string, message?: string) => c<string>('stash_push', { path, message }),
  stashApply: (path: string, index: number, drop: boolean) => c<string>('stash_apply', { path, index, drop }),
  stashDrop: (path: string, index: number) => c<string>('stash_drop', { path, index }),
  tagCreate: (path: string, name: string, sha?: string, message?: string, sign?: boolean) => c<string>('tag_create', { path, name, sha, message, sign }),
  tagDelete: (path: string, name: string) => c<string>('tag_delete', { path, name }),

  /** remote omitted: every remote. */
  fetch: (path: string, remote?: string) => c<string>('fetch', { path, remote }),
  pull: (path: string, rebase: boolean) => c<string>('pull', { path, rebase }),
  push: (path: string, force: boolean) => c<string>('push', { path, force }),
  clone: (url: string, dest: string, opts: { depth?: number; branch?: string; subs?: boolean } = {}) =>
    c<string>('clone_repo', { url, dest, depth: opts.depth, branch: opts.branch, subs: opts.subs }),
  init: (path: string) => c<string>('init_repo', { path }),
  remoteAdd: (path: string, name: string, url: string) => c<string>('remote_add', { path, name, url }),

  readFile: (path: string, file: string) => c<string>('read_file', { path, file }),
  writeResolution: (path: string, file: string, content: string) => c<void>('write_resolution', { path, file, content }),
  resolveSide: (path: string, file: string, side: 'ours' | 'theirs') => c<void>('resolve_side', { path, file, side }),

  commitDetail: (path: string, sha: string) => c<CommitDetail>('commit_detail', { path, sha }),
  commitFileDiff: (path: string, sha: string, file: string) => c<string>('commit_file_diff', { path, sha, file }),
  blame: (path: string, file: string) => c<BlameLine[]>('blame', { path, file }),
  fileHistory: (path: string, file: string) => c<HistoryEntry[]>('file_history', { path, file }),
  reflog: (path: string, limit: number) => c<Reflog[]>('reflog', { path, limit }),

  submodules: (path: string) => c<Submodule[]>('submodules', { path }),
  submoduleAdd: (path: string, url: string, dir: string) => c<string>('submodule_add', { path, url, dir }),
  submoduleUpdate: (path: string) => c<string>('submodule_update', { path }),
  submoduleSync: (path: string) => c<string>('submodule_sync', { path }),
  submoduleRemove: (path: string, dir: string) => c<string>('submodule_remove', { path, dir }),
  worktrees: (path: string) => c<Worktree[]>('worktrees', { path }),
  worktreeAdd: (path: string, dir: string, branch: string) => c<string>('worktree_add', { path, dir, branch }),
  worktreeRemove: (path: string, dir: string) => c<string>('worktree_remove', { path, dir }),
  lfsFiles: (path: string) => c<string>('lfs_files', { path }),
  lfsTrack: (path: string, pattern: string) => c<string>('lfs_track', { path, pattern }),
  terminal: (path: string, line: string) => c<{ output: string; code: number }>('terminal_run', { path, line }),

  tokenSet: (host: string, token: string) => c<void>('token_set', { host, token }),
  tokenHas: (host: string) => c<boolean>('token_has', { host }),
  tokenDelete: (host: string) => c<void>('token_delete', { host }),
  listRepos: (kind: 'github' | 'forgejo', base: string) => c<RemoteRepo[]>('list_repos', { kind, base }),

  pickFolder: async (title = 'Choose a folder') => {
    const r = await open({ directory: true, multiple: false, title })
    return typeof r === 'string' ? r : null
  },
}

export function ago(sec: number): string {
  const s = Math.max(0, Date.now() / 1000 - sec)
  const units: [number, string][] = [[31536000, 'y'], [2592000, 'mo'], [604800, 'w'], [86400, 'd'], [3600, 'h'], [60, 'm']]
  for (const [n, u] of units) if (s >= n) return `${Math.floor(s / n)}${u} ago`
  return 'just now'
}
