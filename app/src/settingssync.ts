/**
 * Which app settings travel through the cloud folder. This is an allow-list on purpose: anything that
 * could run a program (editor commands, commit options such as skipping hooks) or redirect where a key
 * is sent (AI endpoint, accounts) stays on this computer. Tokens are in the OS keychain and never here.
 */
const KEYS = ['githydra.settings', 'githydra.profiles', 'githydra.workspaces']
const PREFIXES = ['githydra.diff.']

export const isSynced = (key: string) => KEYS.includes(key) || PREFIXES.some(p => key.startsWith(p))

type Store = { length: number; key: (i: number) => string | null; getItem: (k: string) => string | null; setItem: (k: string, v: string) => void }

export function exportSettings(s: Store): string {
  const data: Record<string, string> = {}
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i)
    if (k && isSynced(k)) data[k] = s.getItem(k) ?? ''
  }
  return JSON.stringify({ githydra: 1, data }, null, 2)
}

/** Write allowed keys from a saved file into the store. Returns how many were applied. */
export function importSettings(s: Store, json: string): number {
  let v: { githydra?: unknown; data?: unknown }
  try { v = JSON.parse(json) } catch { throw new Error('The settings file is damaged') }
  if (v?.githydra !== 1 || !v.data || typeof v.data !== 'object') throw new Error('This is not a Githydra settings file')
  let n = 0
  for (const [k, val] of Object.entries(v.data)) if (isSynced(k) && typeof val === 'string') { s.setItem(k, val); n++ }
  return n
}
