import { invoke } from '@tauri-apps/api/core'

export type TrackerKind = 'jira' | 'linear'
/** Non-secret connection info. Tokens live only in the OS keychain (backend). */
export type TrackerCfg = { kind: TrackerKind; site: string; email: string }
export type TIssue = { tracker: TrackerKind; key: string; title: string; status: string; status_type: 'todo' | 'progress' | 'done'; url: string; assignee: string; updated: string; description: string }
export type TTransition = { id: string; name: string; status_type: 'todo' | 'progress' | 'done' }

const c = <T,>(cmd: string, args: Record<string, unknown> = {}) => invoke<T>(cmd, args)

export const tk = {
  connect: (cfg: TrackerCfg, token: string) => c<string>('tracker_connect', { cfg, token }),
  test: (cfg: TrackerCfg) => c<string>('tracker_test', { cfg }),
  has: (cfg: TrackerCfg) => c<boolean>('tracker_has', { cfg }),
  disconnect: (cfg: TrackerCfg) => c<void>('tracker_disconnect', { cfg }),
  myIssues: (cfg: TrackerCfg) => c<TIssue[]>('tracker_my_issues', { cfg }),
  search: (cfg: TrackerCfg, query: string) => c<TIssue[]>('tracker_search', { cfg, query }),
  get: (cfg: TrackerCfg, key: string) => c<TIssue>('tracker_get', { cfg, key }),
  transitions: (cfg: TrackerCfg, key: string) => c<TTransition[]>('tracker_transitions', { cfg, key }),
  transition: (cfg: TrackerCfg, key: string, transitionId: string) => c<void>('tracker_transition', { cfg, key, transitionId }),
  comment: (cfg: TrackerCfg, key: string, body: string) => c<void>('tracker_comment', { cfg, key, body }),
}
