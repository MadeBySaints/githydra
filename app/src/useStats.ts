import { useEffect, useRef, useState } from 'react'
import type { CommitStat } from './api_viewx'

export type LoadStats = (shas: string[]) => Promise<CommitStat[]>

/** Change sizes for the rows on screen, fetched shortly after scrolling stops and cached by commit id. */
export function useStats(ids: string[], load?: LoadStats): Map<string, CommitStat> {
  const cache = useRef(new Map<string, CommitStat>())
  const [, bump] = useState(0)
  const key = ids.join()
  useEffect(() => {
    if (!load) return
    const want = ids.filter(i => !cache.current.has(i))
    if (!want.length) return
    const t = setTimeout(() => {
      load(want).then(list => { for (const s of list ?? []) cache.current.set(s.sha, s); bump(n => n + 1) }, () => { /* the column just stays empty */ })
    }, 120)
    return () => clearTimeout(t)
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return cache.current
}
