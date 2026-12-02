/** Terminal tabs per repository, kept while the app runs (so switching repositories does not lose them). */
export type TermTab = { id: number; title: string; dir: string; lines: string[]; history: string[] }
export type Terms = { open: boolean; active: number; next: number; tabs: TermTab[] }

export const MAX_LINES = 300
const store = new Map<string, Terms>()

const fresh = (repo: string): Terms => ({ open: false, active: 0, next: 1, tabs: [{ id: 0, title: 'Output', dir: repo, lines: [], history: [] }] })
export const getTerms = (repo: string) => store.get(repo) ?? fresh(repo)
export const setTerms = (repo: string, t: Terms) => { store.set(repo, t) }

export const append = (t: Terms, id: number, line: string): Terms => ({ ...t, tabs: t.tabs.map(x => x.id === id ? { ...x, lines: [...x.lines, line].slice(-MAX_LINES) } : x) })
export const remember = (t: Terms, id: number, cmd: string): Terms => ({ ...t, tabs: t.tabs.map(x => x.id === id ? { ...x, history: [...x.history.filter(h => h !== cmd), cmd].slice(-50) } : x) })

export function addTab(t: Terms, dir: string, title: string): Terms {
  const id = t.next
  return { ...t, open: true, next: id + 1, active: id, tabs: [...t.tabs, { id, title: `${title} ${id}`, dir, lines: [], history: [] }] }
}

/** The first tab (app output) stays. */
export function closeTab(t: Terms, id: number): Terms {
  if (id === 0) return t
  const i = t.tabs.findIndex(x => x.id === id)
  const tabs = t.tabs.filter(x => x.id !== id)
  return { ...t, tabs, active: t.active === id ? tabs[Math.max(0, i - 1)].id : t.active }
}
