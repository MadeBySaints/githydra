import { invoke } from '@tauri-apps/api/core'
import type { CommitRow } from './api'

export type MergeSim = { supported: boolean; clean: boolean; conflicts: string[]; note: string }
export type MergePreviewData = {
  sim: MergeSim
  commits: { id: string; short: string; summary: string; author: string }[]
  files: { path: string; status: string }[]
  already_merged: boolean
  fast_forward: boolean
}
export type CommitStat = { sha: string; files: number; additions: number; deletions: number }
export type Blob = { mime: string; base64: string; size: number }

const c = <T,>(cmd: string, args: Record<string, unknown> = {}) => invoke<T>(cmd, args)

export const vx = {
  logPage: (path: string, skip: number, limit: number, hidden: string[], onlyCurrent: boolean, pinned?: string | null) =>
    c<CommitRow[]>('commit_log_page', { path, skip, limit, hidden, onlyCurrent, pinned }),
  stats: (path: string, shas: string[]) => c<CommitStat[]>('commit_stats', { path, shas }),
  mergePreview: (path: string, ours: string, theirs: string) => c<MergePreviewData>('merge_preview', { path, ours, theirs }),
  pushBranch: (path: string, branch: string, remoteRef: string) => c<string>('push_branch', { path, branch, remoteRef }),
  /** rev: 'WORKDIR' | 'INDEX' | any commit-ish. Resolves to null when the file does not exist there. */
  readBlob: (path: string, rev: string, file: string) => c<Blob | null>('read_blob', { path, rev, file }),
  diffWs: (path: string, file: string, staged: boolean, ignoreWs: boolean) => c<string>('diff_file_ws', { path, file, staged, ignoreWs }),
  commitDiffWs: (path: string, sha: string, file: string, ignoreWs: boolean) => c<string>('commit_file_diff_ws', { path, sha, file, ignoreWs }),
  writeText: (path: string, file: string, content: string, stage: boolean) => c<void>('write_text_file', { path, file, content, stage }),
}
