import { invoke } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'

export const share = {
  create: (path: string) => invoke<string>('share_create', { path }),
  /** Returns the chosen file, or null if cancelled. */
  saveAs: async (path: string) => {
    const dest = await save({ title: 'Save patch', defaultPath: 'changes.patch', filters: [{ name: 'Patch', extensions: ['patch', 'diff'] }] })
    if (dest) await invoke<void>('share_save', { path, dest })
    return dest
  },
  apply: (path: string, text: string, checkOnly: boolean) => invoke<string>('share_apply', { path, text, checkOnly }),
}
