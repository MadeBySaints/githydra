import { invoke } from '@tauri-apps/api/core'

export type CloudFolder = { service: string; path: string }

export type CloudFile = { name: string; size: number; modified: number }
export type CloudKind = 'patches' | 'backups'

export const cloud = {
  list: (root: string, kind: CloudKind) => invoke<CloudFile[]>('cloud_list', { root, kind }),
  remove: (root: string, kind: CloudKind, name: string) => invoke<void>('cloud_delete', { root, kind, name }),
  savePatch: (path: string, root: string, label: string) => invoke<string>('cloud_patch_save', { path, root, label }),
  backup: (path: string, root: string) => invoke<string>('cloud_backup', { path, root }),
  restore: (root: string, name: string, dest: string) => invoke<string>('cloud_restore', { root, name, dest }),
  writeSettings: (root: string, json: string) => invoke<void>('cloud_settings_write', { root, json }),
  readSettings: (root: string) => invoke<string>('cloud_settings_read', { root }),
  readPatch: (root: string, name: string) => invoke<string>('cloud_patch_read', { root, name }),
  detect: () => invoke<CloudFolder[]>('cloud_detect'),
}
