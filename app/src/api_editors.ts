import { invoke } from '@tauri-apps/api/core'

const c = <T,>(cmd: string, args: Record<string, unknown> = {}) => invoke<T>(cmd, args)

export type Editor = { id: string; name: string; exe: string }

const KEY = 'githydra.editor'
const CUSTOM = 'githydra.editor.custom'
const read = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d } catch { return d } }
const write = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } }

/** Preferred editor id: a detected id, `system` or `custom`. */
export const getDefaultEditor = () => read(KEY, '')
export const setDefaultEditor = (id: string) => write(KEY, id)
export const getCustomCommand = () => read(CUSTOM, 'myeditor --goto "{file}:{line}" "{path}"')
export const setCustomCommand = (t: string) => write(CUSTOM, t)

export const edApi = {
  detect: () => c<Editor[]>('editors_detect'),
  open: (path: string, editor: string, file?: string, line?: number, custom?: string) => c<void>('editor_open', { path, editor, file, line, custom }),
  test: (path: string, custom: string) => c<string>('editor_test', { path, custom }),
}

/** Open the repo folder (or a file at a line) in the user's default editor; falls back to the first detected one. */
export async function openInDefaultEditor(path: string, file?: string, line?: number): Promise<string> {
  let id = getDefaultEditor()
  if (!id) {
    const found = await edApi.detect()
    id = found[0]?.id ?? 'system'
  }
  await edApi.open(path, id, file, line, id === 'custom' ? getCustomCommand() : undefined)
  return id
}
