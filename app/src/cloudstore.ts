/** The synced folder the user chose. Empty means the cloud features are off. This setting never syncs. */
const KEY = 'githydra.cloud'
export const getRoot = (): string => { try { return localStorage.getItem(KEY) ?? '' } catch { return '' } }
export function setRoot(path: string) { try { if (path) localStorage.setItem(KEY, path); else localStorage.removeItem(KEY) } catch { /* storage unavailable */ } }

export const fileSize = (n: number) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`
