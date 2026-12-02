import { useEffect, useRef, useState } from 'react'
import { rm } from './api_remotes'
import { loadSettings } from './Settings'

/** True when an automatic fetch should run. `minutes` 0 means off. */
export const fetchDue = (now: number, last: number, minutes: number) => minutes > 0 && now - last >= minutes * 60_000

/**
 * Keeps a repository view current: refreshes when refs change (also from a terminal or another tool),
 * and fetches all remotes on the interval chosen in Settings. Returns the last auto-fetch error, if any.
 */
export function useLive(path: string, refresh: () => void) {
  const [fetchError, setFetchError] = useState('')
  const again = useRef(refresh); again.current = refresh
  useEffect(() => {
    let stamp = '', last = 0, fetching = false, dead = false
    const tick = async () => {
      if (fetchDue(Date.now(), last, loadSettings().autoFetchMin) && !fetching) {
        fetching = true; last = Date.now()
        rm.autoFetch(path)
          .then(() => { if (!dead) setFetchError('') }, x => { if (!dead) setFetchError(String(x)) })
          .finally(() => { fetching = false })
      }
      try {
        const s = await rm.refsStamp(path)
        if (!dead && stamp && s !== stamp) again.current()
        stamp = s
      } catch { /* the next tick tries again */ }
    }
    tick()
    const t = setInterval(tick, 3000)
    return () => { dead = true; clearInterval(t) }
  }, [path])
  return fetchError
}
