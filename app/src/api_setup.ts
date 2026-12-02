import { invoke } from '@tauri-apps/api/core'

export type Identity = { local_name: string; local_email: string; global_name: string; global_email: string }

export type SshKey = { name: string; path: string; public: string }

export type Sparse = { enabled: boolean; included: string[]; folders: string[] }

const c = <T,>(cmd: string, args: Record<string, unknown> = {}) => invoke<T>(cmd, args)

export const setup = {
  sshKeys: () => c<SshKey[]>('ssh_keys'),
  sshGenerate: (name: string, comment: string, passphrase: string) => c<SshKey>('ssh_generate', { name, comment, passphrase }),
  sparse: (path: string) => c<Sparse>('sparse_get', { path }),
  /** folders omitted: back to a full checkout. */
  setSparse: (path: string, folders?: string[]) => c<string>('sparse_set', { path, folders }),
  identity: (path: string) => c<Identity>('identity_get', { path }),
  setIdentity: (path: string, scope: 'local' | 'global', name: string, email: string) => c<void>('identity_set', { path, scope, name, email }),
}
