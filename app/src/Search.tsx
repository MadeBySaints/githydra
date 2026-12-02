import { useState } from 'react'
import type { CommitRow } from './api'
import { hist, type SearchMode } from './api_history'
import { useUi } from './ui'

export type Found = { rows: CommitRow[]; label: string }

/** Search box: filters the loaded rows as you type, or searches the whole history on Enter. */
export function SearchBox({ path, query, setQuery, onFound, onMode }: { path: string; query: string; setQuery: (q: string) => void; onFound: (f: Found | null) => void; onMode: (wholeHistory: boolean) => void }) {
  const { toast } = useUi()
  const [mode, setMode] = useState<SearchMode | 'loaded'>('loaded')
  const [busy, setBusy] = useState(false)
  const run = async () => {
    if (mode === 'loaded' || !query.trim()) return
    setBusy(true)
    try {
      const rows = await hist.search(path, query, mode)
      onFound({ rows, label: `${rows.length}${rows.length >= 500 ? '+' : ''} result${rows.length === 1 ? '' : 's'} for “${query.trim()}” (${mode})` })
    } catch (x) { toast(String(x), 'err') }
    setBusy(false)
  }
  return (
    <span className="search-box">
      <select value={mode} onChange={e => { const m = e.target.value as SearchMode | 'loaded'; setMode(m); onMode(m !== 'loaded'); onFound(null) }} title="Where to search">
        <option value="loaded">Filter shown</option><option value="message">All: message</option><option value="author">All: author</option>
        <option value="file">All: file name</option><option value="content">All: code changes</option>
      </select>
      <input className="search" value={query} placeholder={mode === 'loaded' ? 'Filter commits (message, author, sha, branch)' : mode === 'content' ? 'Text added or removed, then Enter' : 'Search all history, then Enter'}
        onChange={e => { setQuery(e.target.value); if (!e.target.value) onFound(null) }}
        onKeyDown={e => { if (e.key === 'Enter') run(); if (e.key === 'Escape') { setQuery(''); onFound(null) } }} />
      {busy && <span className="busy">Searching…</span>}
    </span>
  )
}

