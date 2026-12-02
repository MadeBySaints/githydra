import { invoke } from '@tauri-apps/api/core'
import type { CommitRow } from './api'

export type SearchMode = 'message' | 'author' | 'file' | 'content'

const c = <T,>(cmd: string, args: Record<string, unknown> = {}) => invoke<T>(cmd, args)

export const hist = {
  search: (path: string, query: string, mode: SearchMode) => c<CommitRow[]>('search_history', { path, query, mode }),
}
