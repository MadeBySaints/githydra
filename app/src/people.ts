/**
 * The People view: the same history with one lane per author.
 *
 * A lane is a person, not a line of work. Each author keeps a rail down the list - their commits
 * in order, oldest at the bottom - and a handoff is a line that leaves a node and lands in the
 * lane of whoever wrote its parent. Drawn with the right-angled corners the graph used to use
 * everywhere, so People reads differently from Lanes at a glance.
 *
 * Pure, so the arithmetic can be tested without a browser.
 */
import type { CommitRow } from './api'

export type PeoplePlan = {
  /** rows with `lane`, `pass`, `merge_in`, `from_above` and `to_parents` rewritten */
  rows: CommitRow[]
  /** authors that got a lane of their own, busiest first */
  authors: string[]
  /** true when some author was folded into the shared last lane */
  folded: boolean
}

/** Authors with their own lane. A repository with hundreds of contributors would otherwise
 *  stretch the graph column to several thousand pixels. */
export const PEOPLE_MAX = 8

/** How many commits each author has here, busiest first; ties keep their first appearance. */
export function rankAuthors(rows: CommitRow[]): { author: string; n: number }[] {
  const n = new Map<string, number>()
  for (const r of rows) n.set(r.author, (n.get(r.author) ?? 0) + 1)
  return [...n.entries()]
    .map(([author, count]) => ({ author, n: count }))
    .sort((a, b) => b.n - a.n || a.author.localeCompare(b.author))
}

/**
 * Rewrite every row so its lane is its author's lane. `max` authors get a lane of their own;
 * anyone past that shares the last one, which is why the result also says it was folded - the
 * view can then say so instead of pretending that lane is one person.
 */
export function peopleLanes(rows: CommitRow[], max = PEOPLE_MAX): PeoplePlan {
  const ranked = rankAuthors(rows)
  const cap = Math.max(1, Math.min(16, Math.round(max) || PEOPLE_MAX))
  const own = ranked.slice(0, cap).map(a => a.author)
  const authors = own.length ? own : ['?']
  const folded = ranked.length > authors.length
  const last = authors.length - 1
  const laneOf = new Map(authors.map((a, i) => [a, i]))
  const fallback = folded ? last : 0
  const lane = (a: string) => laneOf.get(a) ?? fallback
  const authorById = new Map(rows.map(r => [r.id, r.author]))
  const all = authors.map((_, i) => i)

  return {
    authors,
    folded,
    rows: rows.map(r => {
      const l = lane(r.author)
      const to: number[] = []
      for (const p of r.parents ?? []) {
        const a = authorById.get(p)
        // A parent outside the loaded page has no author here; guessing one would invent a line.
        if (a === undefined) continue
        const pl = lane(a)
        if (pl !== l && !to.includes(pl)) to.push(pl)
      }
      // The author's own rail always continues, so the lane reads as a column rather than dots.
      to.unshift(l)
      return {
        ...r,
        lane: l,
        // Every other rail is drawn straight through this row.
        pass: all.filter(i => i !== l),
        merge_in: [],
        from_above: true,
        to_parents: to,
      }
    }),
  }
}

/** What to say when the lanes are not one author each. */
export const peopleNote = (p: PeoplePlan) =>
  p.folded ? `One lane each for the ${p.authors.length} busiest authors; everyone else shares the last lane.` : ''
