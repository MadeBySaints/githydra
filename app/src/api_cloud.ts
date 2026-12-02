import { invoke } from '@tauri-apps/api/core'

export type CloudFolder = { service: string; path: string }

export type CloudFile = { name: string; size: number; modified: number }
export type CloudKind = 'patches' | 'backups'

export const cloud = {
  list: (root: string, kind: CloudKind) => invoke<CloudFile[]>('cloud_list', { root, kind }),
  remove: (root: string, kind: CloudKind, name: string) => invoke<void>('cloud_delete', { root, kind, name }),
  savePatch: (path: string, root: string, label: string) => invoke<string>('cloud_patch_save', { path, root, label }),
  readPatch: (root: string, name: string) => invoke<string>('cloud_patch_read', { root, name }),
  detect: () => invoke<CloudFolder[]>('cloud_detect'),
}
