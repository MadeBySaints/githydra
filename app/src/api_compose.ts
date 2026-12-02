import { invoke } from '@tauri-apps/api/core'
import type { Draft } from './composelogic'

export const composeApi = {
  apply: (path: string, groups: Draft[]) => invoke<string>('compose_apply', { path, groups }),
}
