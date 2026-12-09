import { useEffect, useState } from 'react'

/**
 * Which shape of the history you are looking at. All four read the same commit list; they only
 * change how it is drawn, so switching never refetches and never loses your place.
 */
export type ViewKind = 'lanes' | 'days' | 'map' | 'people'

export const VIEWS: { id: ViewKind; label: string; hint: string }[] = [
  { id: 'lanes', label: 'Lanes', hint: 'One lane per line of work, with the merging and branching drawn as it happens' },
  { id: 'days', label: 'Days', hint: 'The same lanes, split into days, so a quiet week and a heavy afternoon look different' },
  { id: 'map', label: 'Map', hint: 'Commits pulled into clusters by their parents: a map of the history rather than a list' },
  { id: 'people', label: 'People', hint: 'One lane per author, so you can see who handed work to whom' },
]

const key = (path: string) => 'githydra.view.' + path

/** The chosen view is remembered per repository: a docs repo and a code repo rarely want the same one. */
export function useView(path: string): [ViewKind, (v: ViewKind) => void] {
  const k = key(path)
  const read = (): ViewKind => {
    const v = localStorage.getItem(k)
    return v === 'days' || v === 'map' || v === 'people' ? v : 'lanes'
  }
  const [view, set] = useState<ViewKind>(read)
  useEffect(() => { set(read()) }, [k]) // eslint-disable-line react-hooks/exhaustive-deps
  return [view, (v: ViewKind) => { set(v); try { localStorage.setItem(k, v) } catch { /* ignore */ } }]
}

/**
 * The strip above the column header. It stays pinned while the list scrolls, and the header
 * pins itself right under it, so the columns are always named.
 */
export function ViewTabs({ view, onPick, counts, note }: { view: ViewKind; onPick: (v: ViewKind) => void; counts?: Partial<Record<ViewKind, number>>; note?: string }) {
  return (
    <div className="view-tabs" role="tablist" aria-label="Graph view">
      {VIEWS.map(v => (
        <button key={v.id} role="tab" aria-selected={view === v.id} title={v.hint}
          className={'vt' + (view === v.id ? ' on' : '')} onClick={() => onPick(v.id)}>
          {v.label}
          {counts?.[v.id] ? <span className="n">{counts[v.id]}</span> : null}
        </button>
      ))}
      {note && <span className="vt-note">{note}</span>}
    </div>
  )
}
