import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ago, type CommitRow, type RefLabel } from './api'
import type { MenuItem } from './ui'
import { listScrollTop, windowRange, type Win } from './vxlogic'
import { IssueChips } from './TrackerIssues'
import { Avatar } from './Avatar'
import { GlowSegs, GraphCell, rowSegs, useGlowWidths, useRowHeight, WipCell, wipSegs } from './GraphCell'
import { RefLabels } from './RefLabels'
import { StatCell } from './StatCell'
import type { CommitStat } from './api_viewx'
import { useStats, type LoadStats } from './useStats'
import { laneColor, laneX, PAD } from './graphshape'
import { planBranches, planFor, type RowPlan } from './graphspan'

const MIN_GRAPH_W = 60 // fits the "GRAPH" column header
/** Slack above and below the glow overlay's rows, so a blur at the edge can fade out. */
export const GLOW_PAD = 4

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

/** Rows carry their lane colour as --lc for accents. */
const lane = (l: number) => ({ '--lc': laneColor(l) }) as React.CSSProperties

/**
 * How far past the Branch / Tag cell the pill connector runs. It stops short of the node so
 * it never covers the halo or the ring: 14px out for a commit node, 9px for a merge dot.
 */
/** A real merge has more than one parent. People rewrites `to_parents` into handoff lanes, so the
 *  parent list, when the backend sends one, is the honest source. */
export const isMerge = (r: CommitRow) => (r.parents?.length ?? r.to_parents.length) > 1

const leadEnd = (r: CommitRow) => ({ '--lead-end': laneX(r.lane) - (isMerge(r) ? 10 : 12.5) + 'px' }) as React.CSSProperties

// ---------------------------------------------------------------------------------------------
// Virtualized list, branch visibility, drag and drop
// ---------------------------------------------------------------------------------------------

export const PAGE_SIZE = 500

export type Wip = { total: number; staged: number; conflicts: number; lane: number; linked: boolean; onClick: () => void }

/**
 * Everything a view needs to draw the history. Both lists take exactly this, so the caller can
 * pick one component by view name and pass the same props to either.
 */
export type ListProps = {
  rows: CommitRow[]; gw: number; selected: string | null
  /** bump `n` to scroll commit `id` into the middle of the view */
  reveal?: { id: string; n: number } | null
  loadStats?: LoadStats
  picked?: string[]
  wip?: Wip | null
  /** How many rows a wide branch may borrow (1-3). Reach is twice this, in lanes. */
  span?: number
  /** Corner style: the glide S (Lanes, Days) or today's right angles (People). */
  corners?: RowPlan['corners']
  onSelect: (id: string, e: React.MouseEvent) => void; onMenu: (e: React.MouseEvent, r: CommitRow) => void
  onNeedMore: () => void
  dragRow?: (r: CommitRow) => React.HTMLAttributes<HTMLElement>
  dropRef?: (ref: RefLabel) => React.HTMLAttributes<HTMLElement>
}

/** Where the "uncommitted changes" node sits: HEAD's lane, joined by a line when HEAD is the top row. */
export function wipPlace(rows: CommitRow[]): { lane: number; linked: boolean } {
  const i = rows.findIndex(r => r.refs.some(x => x.head))
  return i < 0 ? { lane: 0, linked: false } : { lane: rows[i].lane, linked: i === 0 }
}

export function WipRow({ wip, gw, h }: { wip: Wip; gw: number; h: number }) {  const parts = [`${wip.total} file${wip.total === 1 ? '' : 's'}`, wip.staged ? `${wip.staged} staged` : '', wip.conflicts ? `${wip.conflicts} conflicted` : ''].filter(Boolean)
  return (
    <div className="commit-row wip" style={lane(wip.lane)} onClick={wip.onClick} title="Show the changes">
      <span />
      {gw > 0 && <WipCell lane={wip.lane} linked={wip.linked} width={gw} height={h} />}
      <span className="msg">Uncommitted changes · {parts.join(', ')}</span><span className="author" /><span className="stat-cell" /><span className="sha" /><span className="when">now</span>
    </div>
  )
}

/** One row's props, so a list can draw a commit without owning the markup. */
export type LineProps = {
  row: CommitRow
  gw: number
  h: number
  plan?: RowPlan
  stat?: CommitStat
  selected: boolean
  onSelect: (id: string, e: React.MouseEvent) => void
  onMenu: (e: React.MouseEvent, r: CommitRow) => void
  dragRow?: (r: CommitRow) => React.HTMLAttributes<HTMLElement>
  dropRef?: (ref: RefLabel) => React.HTMLAttributes<HTMLElement>
}

/**
 * One commit line: pills, graph cell, message, author, changes, sha, time. Shared by every view,
 * so a column resize or a new field lands in all of them at once.
 */
export function CommitLine({ row: r, gw, h, plan, stat, selected, onSelect, onMenu, dragRow, dropRef }: LineProps) {
  return (
    <div style={{ ...lane(r.lane), ...leadEnd(r) }}
      id={'commit-' + r.id}
      role="option" aria-selected={selected}
      className={'commit-row' + (isMerge(r) ? ' merge' : '') + (selected ? ' selected' : '')}
      onMouseDown={e => { if (e.shiftKey) e.preventDefault() }}
      onClick={e => onSelect(r.id, e)} onContextMenu={e => onMenu(e, r)} {...dragRow?.(r)}>
      <RefLabels refs={r.refs} dropRef={dropRef} />
      {gw > 0 && <GraphCell row={r} width={gw} height={h} plan={plan} />}
      <span className="msg" title={r.body ? `${r.summary}\n\n${r.body}` : r.summary}>{r.summary}<IssueChips text={r.summary} />{r.body && <span className="msg-body">{r.body}</span>}</span>
      <span className="author"><Avatar name={r.author} />{r.author}</span>
      <StatCell s={stat} />
      <code className="sha">{r.short}</code>
      <span className="when" title={new Date(r.time * 1000).toLocaleString()}>{ago(r.time)}</span>
    </div>
  )
}

/** Windowed commit list: only rows near the viewport are in the DOM, so huge histories stay smooth. Scrolls inside the nearest `.graph`. */
export function GraphList({ rows, gw, selected, picked, onSelect, onMenu, onNeedMore, dragRow, dropRef, wip, loadStats, reveal, span = 1, corners = 'glide' }: ListProps) {
  const box = useRef<HTMLDivElement>(null)
  const h = useRowHeight()
  const glowW = useGlowWidths()
  const height = useRef(h); height.current = h
  const [win, setWin] = useState<Win>(() => windowRange(0, 900, h, rows.length))
  const more = useRef(onNeedMore); more.current = onNeedMore
  const total = useRef(rows.length); total.current = rows.length

  const compute = useCallback(() => {
    const el = box.current, sc = el?.closest('.graph') as HTMLElement | null
    if (!el || !sc) return
    const top = listScrollTop(sc.getBoundingClientRect().top, el.getBoundingClientRect().top)
    const w = windowRange(top, sc.clientHeight, height.current, total.current)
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
  useEffect(() => { compute() }, [rows.length, h, compute])
  useEffect(() => {
    const el = box.current, sc = el?.closest('.graph') as HTMLElement | null
    const i = reveal ? rows.findIndex(r => r.id === reveal.id) : -1
    if (!el || !sc || i < 0) return
    sc.scrollTo({ top: sc.scrollTop + el.getBoundingClientRect().top - sc.getBoundingClientRect().top + i * height.current - sc.clientHeight / 2 })
  }, [reveal?.n]) // eslint-disable-line react-hooks/exhaustive-deps

  const end = Math.min(win.end, rows.length)
  const start = Math.min(win.start, end)
  const vis = rows.slice(start, end)
  const stats = useStats(vis.map(r => r.id), loadStats)

  /** Arrow keys move the selection without needing a tab stop per row; the list itself is the tab stop. */
  const onKeyDown = (e: React.KeyboardEvent) => {
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End']
    if (!keys.includes(e.key) || !rows.length) return
    e.preventDefault()
    const at = Math.max(0, rows.findIndex(r => r.id === selected))
    const i = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1
      : Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))
    const r = rows[i]
    if (!r) return
    onSelect(r.id, { ctrlKey: false, metaKey: false, shiftKey: false } as unknown as React.MouseEvent)
    const sc = box.current?.closest('.graph') as HTMLElement | null
    sc?.scrollTo({ top: i * height.current - sc.clientHeight / 2 })
  }

  // Planned over every loaded row, not just the visible slice: a branch that starts above the
  // viewport still owns the lane the visible rows must leave out, and a plan that changed with
  // scrolling would make the lane flicker in and out as rows left the window.
  const plan = useMemo(() => planBranches(rows, span), [rows, span])
  const rowPlan = (i: number) => planFor(plan, i, corners)

  // The glow of every visible row lives in one overlay, not in each row. It has to paint above
  // the row tints (a hover or selected row would otherwise dim its own light), and one layer
  // means the row edges can be placed to meet exactly, with one blur pass for all of them.
  // Its left edge comes from a rendered cell, so it follows the columns being resized.
  const wrap = useRef<HTMLDivElement>(null)
  const [gx, setGx] = useState(0)
  useLayoutEffect(() => {
    const el = wrap.current, cell = el?.querySelector('.graph-svg')
    if (!el || !cell) return
    const x = Math.round(cell.getBoundingClientRect().left - el.getBoundingClientRect().left)
    setGx(p => (p === x ? p : x))
  }) // eslint-disable-line react-hooks/exhaustive-deps

  const wipH = wip ? h : 0
  // With the first row on screen the WIP row is part of the band too, so their glows meet.
  const atTop = start === 0
  // The band is a little taller than its rows so a blur at the very top and bottom has room to
  // fade; the ribbons themselves stop exactly on their row, so neighbours abut and never overlap.
  const bandTop = (atTop ? 0 : wipH + start * h) - GLOW_PAD
  const bandH = (atTop ? wipH : 0) + (end - start) * h + GLOW_PAD * 2
  return (
    <div ref={wrap} className="vx-gwrap">
      {wip && <WipRow wip={wip} gw={gw} h={h} />}
      <div ref={box} className="vx-list" role="listbox" aria-label="Commit history" tabIndex={0}
        aria-activedescendant={selected ? `commit-${selected}` : undefined} onKeyDown={onKeyDown}>
        <div role="presentation" style={{ height: start * h }} />
        {vis.map((r, i) => (
          <CommitLine key={r.id} row={r} gw={gw} h={h} plan={rowPlan(start + i)} stat={stats.get(r.id)}
            selected={picked?.length ? !!picked.includes(r.id) : r.id === selected}
            onSelect={onSelect} onMenu={onMenu} dragRow={dragRow} dropRef={dropRef} />
        ))}
        <div role="presentation" style={{ height: Math.max(0, rows.length - end) * h }} />
      </div>
      {gw > 0 && <svg className="vx-glow-layer" width={gw} height={bandH}
        style={{ left: gx, top: bandTop, width: gw, height: bandH }}>
        {atTop && wip?.linked && <GlowSegs segs={wipSegs(wip.lane, h)} dy={-bandTop} widths={glowW} />}
        {vis.map((r, i) => <GlowSegs key={r.id} segs={rowSegs(r, h, rowPlan(start + i))} dy={wipH + (start + i) * h - bandTop} widths={glowW} />)}
      </svg>}
    </div>
  )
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

type DropCtx = {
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
