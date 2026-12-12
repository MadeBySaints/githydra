import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CommitLine, GLOW_PAD, WipRow, type ListProps } from './Graph'
import { GlowSegs, rowSegs, useGlowWidths, useRowHeight } from './GraphCell'
import { daySections, entryOffsets, windowEntries, DAY_H } from './days'
import { listScrollTop } from './vxlogic'
import { planBranches, planFor } from './graphspan'
import { useStats } from './useStats'

/**
 * The Days view: the Lanes list with a hairline header wherever the local day changes.
 *
 * It is a separate list rather than a mode of `GraphList` because the entries no longer share
 * one height, and windowing by index would drift once headers are in the flow. Offsets are
 * precomputed instead, so a scroll position still maps to the right slice.
 */
export function DaysList({ rows, gw, selected, picked, onSelect, onMenu, onNeedMore, dragRow, dropRef, wip, loadStats, reveal, corners = 'glide' }: ListProps) {
  const box = useRef<HTMLDivElement>(null)
  const h = useRowHeight()
  const glowW = useGlowWidths()
  const more = useRef(onNeedMore); more.current = onNeedMore

  // Grouped once per list: the day of a commit never changes while it is loaded.
  const entries = useMemo(() => daySections(rows), [rows])
  const { off, total: totalH } = useMemo(() => entryOffsets(entries, h, DAY_H), [entries, h])
  const plan = useMemo(() => planBranches(rows, corners !== 'curve'), [rows, corners])

  // Entry index → index in `rows`, so the graph plan and the stats stay keyed by commit.
  const rowIndex = useMemo(() => {
    const map = new Array<number>(entries.length).fill(-1)
    let n = 0
    entries.forEach((e, i) => { if (e.t === 'row') map[i] = n++ })
    return map
  }, [entries])

  const [win, setWin] = useState(() => windowEntries(off, 0, 900))
  const compute = useCallback(() => {
    const el = box.current, sc = el?.closest('.graph') as HTMLElement | null
    if (!el || !sc || off.length < 2) return
    const top = listScrollTop(sc.getBoundingClientRect().top, el.getBoundingClientRect().top)
    const w = windowEntries(off, top, sc.clientHeight)
    setWin(p => (p.start === w.start && p.end === w.end ? p : w))
    if (w.end >= entries.length - 40) more.current()
  }, [off, entries.length])

  useEffect(() => {
    const sc = box.current?.closest('.graph') as HTMLElement | null
    if (!sc) return
    let raf = 0
    const on = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(compute) }
    sc.addEventListener('scroll', on, { passive: true })
    const ro = new ResizeObserver(on); ro.observe(sc)
    return () => { sc.removeEventListener('scroll', on); ro.disconnect(); cancelAnimationFrame(raf) }
  }, [compute])
  useEffect(() => { compute() }, [compute, h])

  useEffect(() => {
    const el = box.current, sc = el?.closest('.graph') as HTMLElement | null
    const i = reveal ? entries.findIndex(e => e.t === 'row' && e.row.id === reveal.id) : -1
    if (!el || !sc || i < 0) return
    sc.scrollTo({ top: sc.scrollTop + el.getBoundingClientRect().top - sc.getBoundingClientRect().top + off[i] - sc.clientHeight / 2 })
  }, [reveal?.n]) // eslint-disable-line react-hooks/exhaustive-deps

  const end = Math.min(win.end, entries.length)
  const start = Math.min(win.start, end)
  const vis = entries.slice(start, end)
  const stats = useStats(vis.flatMap(e => (e.t === 'row' ? [e.row.id] : [])), loadStats)

  const wrap = useRef<HTMLDivElement>(null)
  const [gx, setGx] = useState(0)
  useLayoutEffect(() => {
    const el = wrap.current, cell = el?.querySelector('.graph-svg')
    if (!el || !cell) return
    const x = Math.round(cell.getBoundingClientRect().left - el.getBoundingClientRect().left)
    setGx(p => (p === x ? p : x))
  })

  const wipH = wip ? h : 0
  const atTop = start === 0
  const bandTop = (atTop ? 0 : wipH + off[start]) - GLOW_PAD
  const bandH = (atTop ? wipH : 0) + (off[end] - off[start]) + GLOW_PAD * 2

  // Widest day in the whole loaded range, not just the window: a bar that rescaled as you
  // scrolled would make the same afternoon look busy or quiet depending on scroll position.
  const busiest = useMemo(() => Math.max(1, ...entries.flatMap(e => (e.t === 'day' ? [e.count] : []))), [entries])

  /** Same keyboard path as the lanes list: the list is the tab stop, arrows move the selection. */
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const ids = entries.flatMap(x => (x.t === 'row' ? [x.row.id] : []))
    if (!ids.length) return
    const at = Math.max(0, ids.indexOf(selected ?? ''))
    const i = e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1
      : Math.max(0, Math.min(ids.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))
    const id = ids[i]
    if (!id) return
    onSelect(id, { ctrlKey: false, metaKey: false, shiftKey: false } as unknown as React.MouseEvent)
    const entry = entries.findIndex(x => x.t === 'row' && x.row.id === id)
    const sc = box.current?.closest('.graph') as HTMLElement | null
    if (entry >= 0) sc?.scrollTo({ top: off[entry] - sc.clientHeight / 2 })
  }

  return (
    <div ref={wrap} className="vx-gwrap">
      {wip && <WipRow wip={wip} gw={gw} h={h} />}
      <div ref={box} className="vx-list" role="listbox" aria-label="Commits by day" tabIndex={0}
        aria-activedescendant={selected ? `commit-${selected}` : undefined} onKeyDown={onKeyDown}>
        <div role="presentation" style={{ height: off[start] }} />
        {vis.map((e, k) => e.t === 'day'
          ? <div key={e.key} className="day-head" role="presentation">
            <b>{e.label}</b>
            <i className="bar"><u style={{ width: `${Math.max(3, (e.count / busiest) * 100)}%` }} /></i>
            <span className="n">{e.count} commit{e.count === 1 ? '' : 's'}</span>
          </div>
          : <CommitLine key={e.key} row={e.row} gw={gw} h={h} plan={planFor(plan, rowIndex[start + k], corners)}
            stat={stats.get(e.row.id)} selected={picked?.length ? !!picked.includes(e.row.id) : e.row.id === selected}
            onSelect={onSelect} onMenu={onMenu} dragRow={dragRow} dropRef={dropRef} />)}
        <div role="presentation" style={{ height: Math.max(0, totalH - off[end]) }} />
      </div>
      {gw > 0 && <svg className="vx-glow-layer" width={gw} height={bandH}
        style={{ left: gx, top: bandTop, width: gw, height: bandH }}>
        {vis.map((e, k) => e.t === 'row'
          ? <GlowSegs key={e.key} segs={rowSegs(e.row, h, planFor(plan, rowIndex[start + k], corners))}
            dy={wipH + off[start + k] - bandTop} widths={glowW} />
          : null)}
      </svg>}
    </div>
  )
}
