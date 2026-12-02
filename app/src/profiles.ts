/** Saved git identities, kept in this app only. */
export type Profile = { label: string; name: string; email: string }
const KEY = 'githydra.profiles'

export function parseProfiles(raw: string | null): Profile[] {
  try {
    const v = JSON.parse(raw ?? '[]')
    return Array.isArray(v) ? v.filter(p => p && [p.label, p.name, p.email].every(x => typeof x === 'string' && x)) : []
  } catch { return [] }
}
export const loadProfiles = () => { try { return parseProfiles(localStorage.getItem(KEY)) } catch { return [] } }
export function saveProfiles(p: Profile[]) { try { localStorage.setItem(KEY, JSON.stringify(p)) } catch { /* storage unavailable */ } }
/** Add or replace by label. */
export const upsert = (list: Profile[], p: Profile) => [...list.filter(x => x.label !== p.label), p].sort((a, b) => a.label.localeCompare(b.label))
