import { useCallback, useEffect, useRef, useState } from 'react'
import { ago, type CommitRow, type RefLabel } from './api'
import type { MenuItem } from './ui'
import { windowRange, type Win } from './vxlogic'
import { IssueChips } from './TrackerIssues'
import { Avatar } from './Avatar'

const COLORS = ['#f2c35b', '#5ee0ff', '#c69bff', '#5be38c', '#ff8fa3', '#ffb53a', '#7aa2ff']
const LANE_W = 14, ROW_H = 40, PAD = 14
const MIN_GRAPH_W = 60 // fits the "GRAPH" column header
export const laneX = (l: number) => PAD + l * LANE_W
const col = (l: number) => COLORS[l % COLORS.length]

export function graphWidth(rows: CommitRow[]): number {
  let m = 0
  for (const r of rows) {
    m = Math.max(m, r.lane)
    for (const l of r.pass) m = Math.max(m, l)
    for (const l of r.merge_in) m = Math.max(m, l)
    for (const l of r.to_parents) m = Math.max(m, l)
  }
  return Math.max(laneX(m) + PAD, MIN_GRAPH_W)
}

/** One row of the commit graph: pass-through lines, merges in from above, the node, and lines to parents below. */
export function GraphCell({ row, width }: { row: CommitRow; width: number }) {
  const x = laneX(row.lane), mid = ROW_H / 2
  return (
    <svg width={width} height={ROW_H} style={{ display: 'block', overflow: 'visible' }}>
      {row.pass.map(l => <line key={'p' + l} x1={laneX(l)} y1={0} x2={laneX(l)} y2={ROW_H} stroke={col(l)} strokeWidth={2} opacity={0.75} />)}
      {row.from_above && <line x1={x} y1={0} x2={x} y2={mid} stroke={col(row.lane)} strokeWidth={2} opacity={0.75} />}
      {row.merge_in.map(l => <path key={'m' + l} d={`M${laneX(l)} 0 C${laneX(l)} ${mid * 0.8} ${x} ${mid * 0.2} ${x} ${mid}`} fill="none" stroke={col(l)} strokeWidth={2} opacity={0.75} />)}
      {row.to_parents.map((l, i) => l === row.lane
        ? <line key={'t' + i} x1={x} y1={mid} x2={x} y2={ROW_H} stroke={col(l)} strokeWidth={2} opacity={0.75} />
        : <path key={'t' + i} d={`M${x} ${mid} C${x} ${mid * 1.6} ${laneX(l)} ${mid * 1.2} ${laneX(l)} ${ROW_H}`} fill="none" stroke={col(l)} strokeWidth={2} opacity={0.75} />)}
      <circle cx={x} cy={mid} r={row.to_parents.length > 1 ? 6 : 5} fill={col(row.lane)} stroke="#0d0b14" strokeWidth={2} />
    </svg>
  )
}

// ---------------------------------------------------------------------------------------------
// Virtualized list, branch visibility, drag and drop
// ---------------------------------------------------------------------------------------------

export const PAGE_SIZE = 500

export type Wip = { total: number; staged: number; conflicts: number; lane: number; linked: boolean; onClick: () => void }

/** Where the "uncommitted changes" node sits: HEAD's lane, joined by a line when HEAD is the top row. */
export function wipPlace(rows: CommitRow[]): { lane: number; linked: boolean } {
  const i = rows.findIndex(r => r.refs.some(x => x.head))
  return i < 0 ? { lane: 0, linked: false } : { lane: rows[i].lane, linked: i === 0 }
}

function WipRow({ wip, gw }: { wip: Wip; gw: number }) {
  const x = laneX(wip.lane), mid = ROW_H / 2
  const parts = [`${wip.total} file${wip.total === 1 ? '' : 's'}`, wip.staged ? `${wip.staged} staged` : '', wip.conflicts ? `${wip.conflicts} conflicted` : ''].filter(Boolean)
  return (
    <div className="commit-row wip" onClick={wip.onClick} title="Show the changes">
      <span />
      {gw > 0 ? <svg width={gw} height={ROW_H} style={{ display: 'block', overflow: 'visible' }}>
        {wip.linked && <line x1={x} y1={mid} x2={x} y2={ROW_H} stroke={col(wip.lane)} strokeWidth={2} strokeDasharray="3 3" />}
        <circle cx={x} cy={mid} r={5} fill="var(--bg)" stroke={col(wip.lane)} strokeWidth={2} strokeDasharray="3 2" />
      </svg> : <span />}
      <span className="msg">Uncommitted changes · {parts.join(', ')}</span><span /><span className="when">now</span>
    </div>
  )
}

/** Windowed commit list: only rows near the viewport are in the DOM, so huge histories stay smooth. Scrolls inside the nearest `.graph`. */
export function GraphList({ rows, gw, selected, picked, onSelect, onMenu, onNeedMore, dragRow, dropRef, wip }: {
  rows: CommitRow[]; gw: number; selected: string | null
  picked?: string[]
  wip?: Wip | null
  onSelect: (id: string, e: React.MouseEvent) => void; onMenu: (e: React.MouseEvent, r: CommitRow) => void
  onNeedMore: () => void
  dragRow?: (r: CommitRow) => React.HTMLAttributes<HTMLElement>
  dropRef?: (ref: RefLabel) => React.HTMLAttributes<HTMLElement>
}) {
  const box = useRef<HTMLDivElement>(null)
  const [win, setWin] = useState<Win>(() => windowRange(0, 900, ROW_H, rows.length))
  const more = useRef(onNeedMore); more.current = onNeedMore
  const total = useRef(rows.length); total.current = rows.length

  const compute = useCallback(() => {
    const el = box.current, sc = el?.closest('.graph') as HTMLElement | null
    if (!el || !sc) return
    const top = sc.getBoundingClientRect().top - el.getBoundingClientRect().top
    const w = windowRange(top, sc.clientHeight, ROW_H, total.current)
    setWin(p => (p.start === w.start && p.end === w.end && p.padBottom === w.padBottom ? p : w))
    if (w.end >= total.current - 60) more.current()
  }, [])

  useEffect(() => {
    const sc = box.current?.closest('.graph') as HTMLElement | null
    if (!sc) return
    let raf = 0
    const on = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(compute) }
    sc.addEventListener('scroll', on, { passive: true })
    const ro = new ResizeObserver(on); ro.observe(sc)
    return () => { sc.removeEventListener('scroll', on); ro.disconnect(); cancelAnimationFrame(raf) }
  }, [compute])
  useEffect(() => { compute() }, [rows.length, compute])

  const end = Math.min(win.end, rows.length)
  const start = Math.min(win.start, end)
  return (<>
    {wip && <WipRow wip={wip} gw={gw} />}
    <div ref={box} className="vx-list">
      <div style={{ height: start * ROW_H }} />
      {rows.slice(start, end).map(r => (
        <div key={r.id} className={'commit-row' + ((picked?.length ? picked.includes(r.id) : r.id === selected) ? ' selected' : '')} onMouseDown={e => { if (e.shiftKey) e.preventDefault() }} onClick={e => onSelect(r.id, e)} onContextMenu={e => onMenu(e, r)} {...dragRow?.(r)}>
          <span className="refs">{r.refs.map(x => <span key={x.kind + x.name} className={'badge ' + x.kind + (x.head ? ' head' : '')} {...(x.kind !== 'tag' ? dropRef?.(x) : {})}>{x.name}</span>)}</span>
          {gw > 0 ? <GraphCell row={r} width={gw} /> : <span />}
          <span className="msg" title={r.summary}>{r.summary}<IssueChips text={r.summary} /></span>
          <span className="author"><Avatar name={r.author} />{r.author}</span><span className="when">{ago(r.time)}</span>
        </div>
      ))}
      <div style={{ height: Math.max(0, rows.length - end) * ROW_H }} />
    </div>
  </>)
}

export type GraphView = {
  hidden: string[]; isHidden: (key: string) => boolean; onlyCurrent: boolean
  pinned: string | null; togglePin: (key: string) => void
  toggle: (key: string) => void; solo: (key: string, all: string[]) => void; showAll: () => void; setOnlyCurrent: (v: boolean) => void
}

/** Per-repo branch/remote/tag visibility, persisted in localStorage. Keys look like `branch:main`, `remote:origin/main`, `tag:v1`. */
export function useGraphView(path: string): GraphView {
  const k = 'githydra.graphview.' + path
  const read = (): { hidden: string[]; only: boolean; pin: string | null } => {
    try { const j = JSON.parse(localStorage.getItem(k) ?? ''); return { hidden: Array.isArray(j.hidden) ? j.hidden : [], only: !!j.only, pin: typeof j.pin === 'string' ? j.pin : null } } catch { return { hidden: [], only: false, pin: null } }
  }
  const [st, setSt] = useState(read)
  useEffect(() => { setSt(read()) }, [k]) // eslint-disable-line react-hooks/exhaustive-deps
  const save = (n: { hidden: string[]; only: boolean; pin: string | null }) => { setSt(n); try { localStorage.setItem(k, JSON.stringify(n)) } catch { /* ignore */ } }
  return {
    hidden: st.hidden, onlyCurrent: st.only, pinned: st.pin,
    togglePin: key => save({ ...st, pin: st.pin === key ? null : key }),
    isHidden: key => st.hidden.includes(key),
    toggle: key => save({ ...st, hidden: st.hidden.includes(key) ? st.hidden.filter(x => x !== key) : [...st.hidden, key] }),
    solo: (key, all) => save({ ...st, hidden: all.filter(x => x !== key) }),
    showAll: () => save({ ...st, hidden: [] }),
    setOnlyCurrent: v => save({ ...st, only: v }),
  }
}

/** Little eye button for the branch list: click hides/shows, Alt+click solos. */
export function VisToggle({ hidden, onToggle, onSolo }: { hidden: boolean; onToggle: () => void; onSolo: () => void }) {
  return (
    <button className={'vx-eye' + (hidden ? ' off' : '')} title={hidden ? 'Show in graph (Alt+click: solo)' : 'Hide from graph (Alt+click: solo)'}
      onClick={e => { e.stopPropagation(); if (e.altKey) onSolo(); else onToggle() }} onDoubleClick={e => e.stopPropagation()}>{hidden ? '◌' : '◉'}</button>
  )
}

// ---- drag and drop ----
export type DragPayload = { type: 'branch'; name: string; remote: boolean } | { type: 'commit'; id: string; short: string }
export type DropTarget = { name: string; remote: boolean }
const MIME = 'application/x-githydra'

export const dragProps = (p: DragPayload): React.HTMLAttributes<HTMLElement> => ({
  draggable: true,
  onDragStart: e => { e.dataTransfer.setData(MIME, JSON.stringify(p)); e.dataTransfer.setData('text/plain', p.type === 'branch' ? p.name : p.id); e.dataTransfer.effectAllowed = 'copyMove' },
})

export const dropProps = (target: DropTarget, onDrop: (p: DragPayload, t: DropTarget, e: React.DragEvent) => void): React.HTMLAttributes<HTMLElement> => ({
  onDragOver: e => { if (e.dataTransfer.types.includes(MIME)) { e.preventDefault(); e.currentTarget.classList.add('vx-drop') } },
  onDragLeave: e => e.currentTarget.classList.remove('vx-drop'),
  onDrop: e => {
    e.currentTarget.classList.remove('vx-drop')
    try { const p = JSON.parse(e.dataTransfer.getData(MIME)) as DragPayload; e.preventDefault(); e.stopPropagation(); onDrop(p, target, e) } catch { /* not ours */ }
  },
})

export type DropCtx = {
  confirm: (message: string, ok?: string) => Promise<boolean>
  preview: (source: string, target: string, kind: 'merge' | 'rebase') => void
  pushBranch: (branch: string, remoteRef: string) => void
  cherryPickOnto: (sha: string, short: string, branch: string) => void
}

/** What can happen when `p` is dropped on `t`. Every item opens a preview or asks for confirmation before changing anything. */
export function dropMenuItems(ctx: DropCtx, p: DragPayload, t: DropTarget): MenuItem[] {
  if (p.type === 'branch') {
    if (p.name === t.name) return []
    const items: MenuItem[] = []
    if (!t.remote) {
      items.push({ label: `Merge ${p.name} into ${t.name}…`, run: () => ctx.preview(p.name, t.name, 'merge') })
      if (!p.remote) items.push({ label: `Rebase ${p.name} onto ${t.name}…`, run: () => ctx.preview(p.name, t.name, 'rebase') })
    } else if (!p.remote) {
      items.push({ label: `Push ${p.name} to ${t.name}…`, run: async () => { if (await ctx.confirm(`Push ${p.name} to ${t.name}? (no force)`, 'Push')) ctx.pushBranch(p.name, t.name) } })
    }
    return items
  }
  if (t.remote) return []
  return [{ label: `Cherry-pick ${p.short} onto ${t.name}…`, run: () => ctx.cherryPickOnto(p.id, p.short, t.name) }]
}
