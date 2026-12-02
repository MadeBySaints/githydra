import { invoke } from '@tauri-apps/api/core'

export type CloudFolder = { service: string; path: string }

export const cloud = {
  detect: () => invoke<CloudFolder[]>('cloud_detect'),
}
