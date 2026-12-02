import { invoke } from '@tauri-apps/api/core'

export type Remote = { name: string; url: string }

const c = <T,>(cmd: string, args: Record<string, unknown> = {}) => invoke<T>(cmd, args)

export const rm = {
  list: (path: string) => c<Remote[]>('remote_list', { path }),
  /** tag omitted: push all tags. */
  pushTag: (path: string, remote: string, tag?: string) => c<string>('tag_push', { path, remote, tag }),
}
