import { useState } from 'react'
import type { CommitRow, TodoItem } from './api'
import { Modal } from './ui'

/** Interactive rebase editor: reorder, squash, fixup, drop. `commits` is newest-first, ending just above the base. */
export function RebaseDialog({ base, commits, initial, onRun, onClose }: {
  base: string; commits: CommitRow[]; initial?: Record<string, TodoItem['action']>; onClose: () => void; onRun: (todo: TodoItem[]) => void
}) {
  const [items, setItems] = useState(() => [...commits].reverse().map(c => ({ c, action: initial?.[c.id] ?? ('pick' as TodoItem['action']) })))
  const move = (i: number, d: number) => setItems(p => {
    const j = i + d
    if (j < 0 || j >= p.length) return p
    const x = [...p]; [x[i], x[j]] = [x[j], x[i]]; return x
  })
  const set = (i: number, action: TodoItem['action']) => setItems(p => p.map((x, k) => (k === i ? { ...x, action } : x)))
  const bad = items.length > 0 && items[0].action !== 'drop' && ['squash', 'fixup'].includes(items[0].action)

  return (
    <Modal title={`Interactive rebase onto ${base.slice(0, 7)}`} wide onClose={onClose}>
      <p className="faint">Oldest commit first. Squash and fixup fold a commit into the one above it.</p>
      <div className="rebase-list">
        {items.map((x, i) => (
          <div key={x.c.id} className={'rebase-row' + (x.action === 'drop' ? ' dropped' : '')}>
            <select value={x.action} onChange={e => set(i, e.target.value as TodoItem['action'])}>
              <option>pick</option><option>squash</option><option>fixup</option><option>drop</option>
            </select>
            <code>{x.c.short}</code>
            <span className="msg">{x.c.summary}</span>
            <button className="link" onClick={() => move(i, -1)}>↑</button>
            <button className="link" onClick={() => move(i, 1)}>↓</button>
          </div>
        ))}
      </div>
      {bad && <div className="faint" style={{ color: 'var(--bad)' }}>The first commit cannot be squash or fixup.</div>}
      <div className="row">
        <button className="tab" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={bad || items.length === 0} style={{ width: 'auto', margin: 0, padding: '7px 18px' }}
          onClick={() => onRun(items.map(x => ({ action: x.action, sha: x.c.id })))}>Start rebase</button>
      </div>
    </Modal>
  )
}
