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

/** The Branch / Tag cell: the most important label, a "+N" with the rest, and a line leading to the commit. */
export function RefLabels({ refs, dropRef }: { refs: RefLabel[]; dropRef?: Drop }) {
  if (!refs.length) return <span />
  const [first, ...rest] = groupRefs(refs)
  return (
    <span className="ref-cell">
      <Pill g={first} dropRef={dropRef} />
      {rest.length > 0 && <span className="ref-more" onClick={e => e.stopPropagation()}>+{rest.length}<span className="ref-pop">{rest.map(g => <Pill key={g.name + g.tag} g={g} dropRef={dropRef} />)}</span></span>}
      <span className="ref-line" />
    </span>
  )
}
