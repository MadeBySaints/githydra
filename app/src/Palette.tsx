import { useEffect, useMemo, useRef, useState } from 'react'

export type PaletteItem = { label: string; hint?: string; run: () => void }

export function Palette({ items, onClose }: { items: PaletteItem[]; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [i, setI] = useState(0)
  const list = useMemo(() => {
    const t = q.toLowerCase().split(/\s+/).filter(Boolean)
    return items.filter(it => t.every(w => (it.label + ' ' + (it.hint ?? '')).toLowerCase().includes(w))).slice(0, 12)
  }, [q, items])
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { ref.current?.focus() }, [])
  const go = (it?: PaletteItem) => { if (it) { onClose(); it.run() } }
  return (
    <div className="overlay top" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="modal palette">
        <input ref={ref} placeholder="Type a command or branch name…" value={q}
          onChange={e => { setQ(e.target.value); setI(0) }}
          onKeyDown={e => {
            if (e.key === 'Escape') onClose()
            else if (e.key === 'ArrowDown') { e.preventDefault(); setI(x => Math.min(x + 1, list.length - 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setI(x => Math.max(x - 1, 0)) }
            else if (e.key === 'Enter') go(list[i])
          }} />
        {list.map((it, k) => (
          <div key={it.label + k} className={'pal-item' + (k === i ? ' active' : '')} onMouseEnter={() => setI(k)} onClick={() => go(it)}>
            {it.label}{it.hint && <span className="faint">{it.hint}</span>}
          </div>
        ))}
        {list.length === 0 && <div className="faint" style={{ padding: 10 }}>No matches</div>}
      </div>
    </div>
  )
}
