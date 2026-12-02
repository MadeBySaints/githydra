import { useMemo, useState } from 'react'
import { buildPatch, parseDiff } from './patch'

export type DiffMode = 'unstaged' | 'staged' | 'commit'

/** Unified diff viewer. For working-tree diffs it supports staging/unstaging whole hunks or selected lines. */
export function DiffView({ title, text, mode, onApply, onClose, extra }: {
  title: string; text: string; mode: DiffMode; onClose: () => void
  onApply?: (patch: string, reverse: boolean) => void; extra?: React.ReactNode
}) {
  const parsed = useMemo(() => parseDiff(text), [text])
  const [sel, setSel] = useState<Record<number, Set<number>>>({})
  const editable = mode !== 'commit' && !!onApply
  const reverse = mode === 'staged'

  const toggle = (h: number, i: number) => setSel(s => {
    const next = new Set(s[h] ?? []); next.has(i) ? next.delete(i) : next.add(i)
    return { ...s, [h]: next }
  })
  const apply = (h: number, lines: Set<number> | null) => {
    const patch = buildPatch(parsed, h, lines, reverse)
    if (patch && onApply) { onApply(patch, reverse); setSel({}) }
  }

  return (
    <div className="diff">
      <div className="diff-head">
        <b>{title}</b><span className="badge">{mode}</span>
        {extra}
        <button className="tab" style={{ marginLeft: 'auto' }} onClick={onClose}>Close ×</button>
      </div>
      {parsed.hunks.length === 0 && <div className="empty small">{text.includes('Binary') ? 'Binary file' : 'No changes to show'}</div>}
      {parsed.hunks.map((h, hi) => {
        const chosen = sel[hi] ?? new Set<number>()
        return (
          <div key={hi} className="hunk-box">
            <div className="dl hunk hunk-head">
              <span>{h.header}</span>
              {editable && <span className="hunk-actions">
                {chosen.size > 0 && <button className="link" onClick={() => apply(hi, chosen)}>{reverse ? 'Unstage' : 'Stage'} {chosen.size} line{chosen.size > 1 ? 's' : ''}</button>}
                <button className="link" onClick={() => apply(hi, null)}>{reverse ? 'Unstage hunk' : 'Stage hunk'}</button>
              </span>}
            </div>
            {h.lines.map((l, li) => {
              const t = l[0]
              const changeable = editable && (t === '+' || t === '-')
              return (
                <div key={li} className={'dl ' + (t === '+' ? 'add' : t === '-' ? 'del' : '')}>
                  <span className="gutter">{changeable && <input type="checkbox" checked={chosen.has(li)} onChange={() => toggle(hi, li)} />}</span>
                  {l || ' '}
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}
