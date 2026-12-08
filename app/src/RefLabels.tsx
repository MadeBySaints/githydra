import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { RefLabel } from './api'
import { Icon } from './icons'
import { groupRefs, refTitle, type RefGroup } from './reflogic'

type Drop = (ref: RefLabel) => React.HTMLAttributes<HTMLElement>

function Pill({ g, dropRef }: { g: RefGroup; dropRef?: Drop }) {
  const target = g.local ?? g.remotes[0]
  return (
    <span className={'ref-pill' + (g.head ? ' head' : '') + (g.tag ? ' tag' : '')} title={refTitle(g)} {...(target ? dropRef?.(target) : {})}>
      {g.head && <Icon name="check" size={11} />}
      <span className="ref-name">{g.name}</span>
      {g.tag ? <Icon name="tag" size={11} /> : <>{g.local && <Icon name="laptop" size={11} />}{g.remotes.length > 0 && <Icon name="cloud" size={11} />}</>}
    </span>
  )
}

/**
 * The `+N` list. It lives in a portal on the body because the graph is a scroll container and would
 * clip a popup anchored to a row near its edge. It keeps the row's lane colour, and flips above the
 * badge when there is no room below.
 */
function RefPop({ anchor, onEnter, onLeave, children }: { anchor: React.RefObject<HTMLSpanElement | null>; onEnter: () => void; onLeave: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLSpanElement>(null)
  const [pos, setPos] = useState<React.CSSProperties>({ top: -9999, left: -9999 })
  useLayoutEffect(() => {
    const a = anchor.current, b = box.current
    if (!a || !b) return
    const r = a.getBoundingClientRect(), br = b.getBoundingClientRect()
    const left = Math.max(8, Math.min(r.left, window.innerWidth - br.width - 8))
    const below = r.bottom + 4
    const top = below + br.height > window.innerHeight - 8 ? Math.max(8, r.top - br.height - 4) : below
    const lc = getComputedStyle(a).getPropertyValue('--lc').trim()
    setPos({ top, left, ...(lc ? ({ '--lc': lc } as React.CSSProperties) : {}) })
  }, [anchor])
  return createPortal(
    <span ref={box} className="ref-pop" style={pos} onMouseEnter={onEnter} onMouseLeave={onLeave} onClick={e => e.stopPropagation()}>{children}</span>,
    document.body,
  )
}

function RefCell({ refs, dropRef }: { refs: RefLabel[]; dropRef?: Drop }) {
  const [first, ...rest] = groupRefs(refs)
  const [open, setOpen] = useState(false)
  const more = useRef<HTMLSpanElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const enter = () => { window.clearTimeout(timer.current); setOpen(true) }
  const leave = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setOpen(false), 140) }
  useEffect(() => () => window.clearTimeout(timer.current), [])
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [open])
  return (
    <span className="ref-cell">
      <Pill g={first} dropRef={dropRef} />
      {rest.length > 0 && (
        <span ref={more} className="ref-more" title={`${rest.length} more ref${rest.length === 1 ? '' : 's'} on this commit`}
          onMouseEnter={enter} onMouseLeave={leave}
          onClick={e => { e.stopPropagation(); setOpen(v => !v) }}>
          +{rest.length}
          {open && <RefPop anchor={more} onEnter={enter} onLeave={leave}>{rest.map(g => <Pill key={g.name + g.tag} g={g} dropRef={dropRef} />)}</RefPop>}
        </span>
      )}
      <span className="ref-line" />
    </span>
  )
}

/** The Branch / Tag cell: the most important label, a "+N" with the rest, and a line leading to the commit. */
export function RefLabels({ refs, dropRef }: { refs: RefLabel[]; dropRef?: Drop }) {
  if (!refs.length) return <span />
  return <RefCell refs={refs} dropRef={dropRef} />
}
