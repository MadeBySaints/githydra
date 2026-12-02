import type { ReactNode } from 'react'
import { Icon, type IconName } from './icons'
import { useUi, type MenuItem } from './ui'

/** A toolbar button with its icon above the label; `items` adds a drop-down beside it. */
export function Tool({ icon, label, onClick, title, disabled, badge, items }: {
  icon: IconName; label: string; onClick: () => void; title?: string; disabled?: boolean; badge?: number; items?: MenuItem[]
}) {
  const { menu } = useUi()
  const main = (
    <button className="tool" onClick={onClick} title={title ?? label} disabled={disabled}>
      <span className="tool-ico"><Icon name={icon} size={18} />{!!badge && <span className="tool-badge">{badge}</span>}</span>
      <span>{label}</span>
    </button>
  )
  if (!items) return main
  return (
    <span className="tool-split">{main}
      <button className="tool-caret" title={`${label} options`} onClick={e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); menu({ clientX: r.left - 24, clientY: r.bottom + 4, preventDefault: () => {} }, items) }}>▾</button>
    </span>
  )
}

/** Repository and current branch, with a branch switcher. */
export function Crumbs({ repo, branch, branches, onCheckout }: { repo: string; branch: string; branches: string[]; onCheckout: (b: string) => void }) {
  const { menu } = useUi()
  const open = (e: React.MouseEvent) => {
    e.stopPropagation()
    const r = e.currentTarget.getBoundingClientRect()
    const items: MenuItem[] = branches.filter(b => b !== branch).slice(0, 20).map(b => ({ label: `Check out ${b}`, run: () => onCheckout(b) }))
    if (items.length) menu({ clientX: r.left, clientY: r.bottom + 4, preventDefault: () => {} }, items)
  }
  return (
    <div className="crumbs">
      <Field label="repository"><b title={repo}>{repo}</b></Field>
      <span className="crumb-sep"><Icon name="chevron" size={11} /></span>
      <Field label="branch"><button onClick={open} title={`${branch}\nClick to switch branch`}><Icon name="branch" size={12} /><b>{branch}</b> ▾</button></Field>
    </div>
  )
}

const Field = ({ label, children }: { label: string; children: ReactNode }) => <div className="crumb"><small>{label}</small>{children}</div>
