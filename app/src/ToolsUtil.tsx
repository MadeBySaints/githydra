import { useCallback } from 'react'
import { useUi } from './ui'

export type PanelProps = { path: string; onChanged: () => void }

/** Runs an async action, toasts its text result or error, and refreshes the repo on success. */
export function useAct(onChanged: () => void) {
  const { toast } = useUi()
  return useCallback(async <T,>(label: string, fn: () => Promise<T>): Promise<boolean> => {
    try {
      const r = await fn()
      toast(typeof r === 'string' && r.trim() ? r : `${label}: done`)
      onChanged()
      return true
    } catch (x) { toast(String(x), 'err'); return false }
  }, [onChanged, toast])
}
