import { invoke } from '@tauri-apps/api/core'

export type Remote = { name: string; url: string }

const c = <T,>(cmd: string, args: Record<string, unknown> = {}) => invoke<T>(cmd, args)

export const rm = {
  list: (path: string) => c<Remote[]>('remote_list', { path }),
  /** tag omitted: push all tags. */
  pushTag: (path: string, remote: string, tag?: string) => c<string>('tag_push', { path, remote, tag }),
  deleteRef: (path: string, remote: string, kind: 'branch' | 'tag', name: string) => c<string>('remote_ref_delete', { path, remote, kind, name }),
  setUrl: (path: string, name: string, url: string) => c<string>('remote_set_url', { path, name, url }),
  rename: (path: string, old: string, name: string) => c<string>('remote_rename', { path, old, new: name }),
  remove: (path: string, name: string) => c<string>('remote_remove', { path, name }),
  add: (path: string, name: string, url: string) => c<string>('remote_add', { path, name, url }),
  autoFetch: (path: string) => c<void>('auto_fetch', { path }),
  refsStamp: (path: string) => c<string>('refs_stamp', { path }),
  pushTo: (path: string, remote: string, force = false) => c<string>('push_to', { path, remote, force }),
  /** upstream omitted: stop tracking. */
  setUpstream: (path: string, branch: string, upstream?: string) => c<string>('set_upstream', { path, branch, upstream }),
}

/** Split a remote branch like `origin/feature/x` using the configured remote names (which may contain slashes). */
export function splitRemoteRef(ref: string, remotes: Remote[]): { remote: string; branch: string } | null {
  const r = remotes.filter(x => ref.startsWith(x.name + '/')).sort((a, b) => b.name.length - a.name.length)[0]
  return r ? { remote: r.name, branch: ref.slice(r.name.length + 1) } : null
}
