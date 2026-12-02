import { useEffect, useMemo, useState } from 'react'
import { vx } from './api_viewx'
import { Editor } from './Editor'
import { ImageDiff } from './ImageDiff'
import { buildPatch, parseDiff } from './patch'
import { intraLine, isImagePath, pairSideBySide, type Seg } from './vxlogic'

export type DiffMode = 'unstaged' | 'staged' | 'commit'
type Layout = 'unified' | 'split'

const pref = <T extends string | boolean>(k: string, d: T): T => { try { const v = localStorage.getItem('githydra.diff.' + k); return v === null ? d : (typeof d === 'boolean' ? v === '1' : v) as T } catch { return d } }
const setPref = (k: string, v: string | boolean) => { try { localStorage.setItem('githydra.diff.' + k, typeof v === 'boolean' ? (v ? '1' : '0') : v) } catch { /* ignore */ } }

function Segs({ segs, text, cls }: { segs?: Seg[]; text: string; cls: string }) {
  if (!segs) return <>{text || ' '}</>
  return <>{segs.map((s, i) => s.changed ? <mark key={i} className={'vx-w ' + cls}>{s.text}</mark> : <span key={i}>{s.text}</span>)}</>
}

/**
 * Diff viewer: unified or side-by-side, word-level highlights, ignore-whitespace, image diff and an inline editor.
 * For working-tree diffs it supports staging/unstaging whole hunks or selected lines.
 * `repo` + `file` (and `sha` for commit diffs) enable the whitespace toggle, image diff and editor.
 */
export function DiffView({ title, text, mode, onApply, onClose, extra, repo, file, sha, onChanged }: {
  title: string; text: string; mode: DiffMode; onClose: () => void
  onApply?: (patch: string, reverse: boolean) => void; extra?: React.ReactNode
  repo?: string; file?: string; sha?: string; onChanged?: () => void
}) {
  const [layout, setLayout] = useState<Layout>(() => pref<string>('layout', 'unified') as Layout)
  const [words, setWords] = useState<boolean>(() => pref<boolean>('words', true))
  const [ws, setWs] = useState(false)
  const [alt, setAlt] = useState<string | null>(null) // text fetched locally (whitespace-ignored or after an edit)
  const [editing, setEditing] = useState(false)
  const [sel, setSel] = useState<Record<number, Set<number>>>({})
  const canFetch = !!repo && !!file && (mode !== 'commit' || !!sha)
  const image = canFetch && isImagePath(file!)

  const fetchDiff = (ignore: boolean) => mode === 'commit' ? vx.commitDiffWs(repo!, sha!, file!, ignore) : vx.diffWs(repo!, file!, mode === 'staged', ignore)
  useEffect(() => {
    if (!canFetch || !ws) { setAlt(null); return }
    let live = true
    fetchDiff(true).then(t => live && setAlt(t)).catch(() => live && setAlt(null))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws, text, repo, file, sha, mode])
  useEffect(() => { setEditing(false) }, [file, mode])

  const shown = alt ?? text
  const parsed = useMemo(() => parseDiff(shown), [shown])
  const editable = mode !== 'commit' && !!onApply && !ws
  const reverse = mode === 'staged'

  const toggle = (h: number, i: number) => setSel(s => {
    const next = new Set(s[h] ?? []); if (next.has(i)) next.delete(i); else next.add(i)
    return { ...s, [h]: next }
  })
  const apply = (h: number, lines: Set<number> | null) => {
    const patch = buildPatch(parsed, h, lines, reverse)
    if (patch && onApply) { onApply(patch, reverse); setSel({}) }
  }
  const lay = (l: Layout) => { setLayout(l); setPref('layout', l) }

  const head = (
    <div className="diff-head">
      <b>{title}</b><span className="badge">{mode}</span>
      {extra}
      <span className="vx-seg">
        <button className={'tab' + (layout === 'unified' ? ' active' : '')} onClick={() => lay('unified')}>Unified</button>
        <button className={'tab' + (layout === 'split' ? ' active' : '')} onClick={() => lay('split')}>Split</button>
      </span>
      <label className="check vx-opt" title="Highlight changed words inside modified lines"><input type="checkbox" checked={words} onChange={e => { setWords(e.target.checked); setPref('words', e.target.checked) }} /> Words</label>
      {canFetch && !image && <label className="check vx-opt" title="Ignore whitespace changes (hunk staging is disabled while on)"><input type="checkbox" checked={ws} onChange={e => setWs(e.target.checked)} /> Ignore whitespace</label>}
      {canFetch && mode !== 'commit' && !image && <button className="link" onClick={() => setEditing(true)}>Edit file</button>}
      <button className="tab" style={{ marginLeft: 'auto' }} onClick={onClose}>Close ×</button>
    </div>
  )

  if (editing && repo && file) return (
    <div className="diff">{head}
      <Editor repo={repo} file={file} onClose={() => setEditing(false)}
        onSaved={() => { onChanged?.(); fetchDiff(ws).then(setAlt).catch(() => {}) }} />
    </div>
  )

  const stat = (l: string) => (l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : '')

  return (
    <div className="diff">
      {head}
      {image && <ImageDiff repo={repo!} file={file!} mode={mode} sha={sha} />}
      {!image && parsed.hunks.length === 0 && <div className="empty small">{shown.includes('Binary') ? 'Binary file' : ws ? 'No changes besides whitespace' : 'No changes to show'}</div>}
      {!image && parsed.hunks.map((h, hi) => {
        const chosen = sel[hi] ?? new Set<number>()
        const intra = words ? intraLine(h.lines) : new Map<number, Seg[]>()
        return (
          <div key={hi} className="hunk-box">
            <div className="dl hunk hunk-head">
              <span>{h.header}</span>
              {editable && <span className="hunk-actions">
                {chosen.size > 0 && <button className="link" onClick={() => apply(hi, chosen)}>{reverse ? 'Unstage' : 'Stage'} {chosen.size} line{chosen.size > 1 ? 's' : ''}</button>}
                <button className="link" onClick={() => apply(hi, null)}>{reverse ? 'Unstage hunk' : 'Stage hunk'}</button>
              </span>}
            </div>
            {layout === 'unified' && h.lines.map((l, li) => {
              const t = l[0]
              const changeable = editable && (t === '+' || t === '-')
              return (
                <div key={li} className={'dl ' + stat(l)}>
                  <span className="gutter">{changeable && <input type="checkbox" checked={chosen.has(li)} onChange={() => toggle(hi, li)} />}</span>
                  {intra.has(li) ? <span className="vx-line">{t}<Segs segs={intra.get(li)} text={l.slice(1)} cls={stat(l)} /></span> : <span className="vx-line">{l || ' '}</span>}
                </div>
              )
            })}
            {layout === 'split' && pairSideBySide(h.header, h.lines).map((r, ri) => {
              const cell = (c: typeof r.left) => {
                const cls = c ? (c.t === '+' ? 'add' : c.t === '-' ? 'del' : '') : 'vx-empty'
                const changeable = editable && !!c && c.t !== ' '
                return (
                  <div className={'vx-cell ' + cls}>
                    <span className="gutter">{changeable && <input type="checkbox" checked={chosen.has(c!.idx)} onChange={() => toggle(hi, c!.idx)} />}</span>
                    <span className="vx-no">{c?.no ?? ''}</span>
                    <span className="vx-txt">{c ? <Segs segs={intra.get(c.idx)} text={c.text} cls={cls} /> : ''}</span>
                  </div>
                )
              }
              return <div key={ri} className="vx-split">{cell(r.left)}{cell(r.right)}</div>
            })}
          </div>
        )
      })}
    </div>
  )
}
