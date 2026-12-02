import type { TrackerCfg } from './api_trackers'

/** Issue keys look like ABC-123 (Jira project key or Linear team key). */
const KEY_RE = /\b[A-Z][A-Z0-9]+-\d+\b/g
/** Things that look like keys but are not issues. */
const NOT_ISSUE = /^(UTF|ISO|SHA|MD|CVE|RFC|HTTP|HTTPS|X|WIN|ES|IPV|TLS|SSL|AES|RSA|PNG|JPEG|UTC)\d*-\d+$/

/** Unique issue keys in a commit message, in order of appearance. */
export function extractKeys(text: string): string[] {
  const out: string[] = []
  for (const m of text.match(KEY_RE) ?? []) if (!NOT_ISSUE.test(m) && !out.includes(m)) out.push(m)
  return out
}

/** `ABC-123-short-title`: key plus a lowercase ASCII slug of the title, at most `max` chars of slug. */
export function branchName(key: string, title: string, max = 40): string {
  let slug = title.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if (slug.length > max) {
    slug = slug.slice(0, max)
    const cut = slug.lastIndexOf('-')
    if (cut > max / 2) slug = slug.slice(0, cut)
    slug = slug.replace(/-+$/, '')
  }
  return slug ? `${key}-${slug}` : key
}

export type TrackerState = {
  jira?: { site: string; email: string; enabled: boolean }
  linear?: { enabled: boolean }
}
export const TRACKERS_KEY = 'githydra.trackers'

export function parseTrackers(raw: string | null): TrackerState {
  try {
    const v = JSON.parse(raw ?? '{}')
    const out: TrackerState = {}
    if (v?.jira && typeof v.jira.site === 'string' && typeof v.jira.email === 'string') out.jira = { site: v.jira.site, email: v.jira.email, enabled: v.jira.enabled !== false }
    if (v?.linear) out.linear = { enabled: v.linear.enabled !== false }
    return out
  } catch { return {} }
}

export function loadTrackers(): TrackerState {
  try { return parseTrackers(localStorage.getItem(TRACKERS_KEY)) } catch { return {} }
}
export function saveTrackers(s: TrackerState) {
  try { localStorage.setItem(TRACKERS_KEY, JSON.stringify(s)) } catch { /* private mode */ }
  try { window.dispatchEvent(new Event('githydra-trackers')) } catch { /* no window */ }
}

/** Enabled trackers as backend configs. */
export function activeCfgs(s: TrackerState): TrackerCfg[] {
  const out: TrackerCfg[] = []
  if (s.jira?.enabled) out.push({ kind: 'jira', site: s.jira.site, email: s.jira.email })
  if (s.linear?.enabled) out.push({ kind: 'linear', site: '', email: '' })
  return out
}
