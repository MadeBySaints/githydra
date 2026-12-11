import { useEffect, useState } from 'react'
import { check, type Update } from '@tauri-apps/plugin-updater'
import { relaunch } from '@tauri-apps/plugin-process'
import { Modal, useUi } from './ui'
import {
  ALWAYS_ON, DEFAULT_COLS, DEFAULT_FIELDS, GRAPH_COL_DEFS, sanitizeCols, sanitizeFields,
  type GraphCols, type GraphFields,
} from './graphcols'
import { MAP_LIMIT_DEFAULT, MAP_LIMITS } from './map'
import './themes.css'

export const THEMES = [
  ['dark', 'BoardHydra dark'], ['light', 'Light'], ['contrast', 'High contrast'],
  ['midnight', 'Midnight blue'], ['forest', 'Forest'], ['solarized', 'Solarized dark'],
] as const

export type Settings = {
  theme: string; fontSize: number; density: 'compact' | 'normal' | 'roomy'
  sideW: number; detailW: number; sideOpen: boolean; detailOpen: boolean; autoFetchMin: number
  /** Widths of the graph columns, in px. */
  graphCols: GraphCols
  /** Which optional graph fields are drawn. */
  graphFields: GraphFields
  /**
   * How a lane change is drawn: `angle` keeps one angle for every turn and borrows the rows a
   * wide hop needs, `curve` squeezes every turn into its own row so no corner is ever drawn.
   */
  turns: 'angle' | 'curve'
  /** How many commits the Map view may draw. */
  mapNodes: number
}
export const DEFAULTS: Settings = {
  theme: 'dark', fontSize: 14, density: 'normal', sideW: 252, detailW: 340, sideOpen: true, detailOpen: true, autoFetchMin: 0,
  graphCols: { ...DEFAULT_COLS }, graphFields: { ...DEFAULT_FIELDS }, turns: 'angle', mapNodes: MAP_LIMIT_DEFAULT,
}
const KEY = 'githydra.settings'
const ROW = { compact: 30, normal: 40, roomy: 50 }
const asMapNodes = (n: unknown): number => {
  const v = Math.round(Number(n))
  return (MAP_LIMITS as readonly number[]).includes(v) ? v : MAP_LIMIT_DEFAULT
}

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}')
    return {
      ...DEFAULTS, ...raw,
      graphCols: sanitizeCols(raw?.graphCols),
      graphFields: sanitizeFields(raw?.graphFields),
      turns: raw?.turns === 'curve' ? 'curve' : 'angle',
      mapNodes: asMapNodes(raw?.mapNodes),
    }
  } catch { return { ...DEFAULTS, graphCols: { ...DEFAULT_COLS }, graphFields: { ...DEFAULT_FIELDS } } }
}
function applySettings(s: Settings) {
  const r = document.documentElement
  r.dataset.theme = s.theme
  r.style.setProperty('--fs', s.fontSize + 'px')
  r.style.setProperty('--row-h', ROW[s.density] + 'px')
  r.style.setProperty('--side-w', (s.sideOpen ? s.sideW : 0) + 'px')
  r.style.setProperty('--detail-w', (s.detailOpen ? s.detailW : 0) + 'px')
}
export function useSettings() {
  const [s, set] = useState<Settings>(loadSettings)
  useEffect(() => { applySettings(s); try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { /* ignore */ } }, [s])
  return [s, (p: Partial<Settings>) => set(prev => ({ ...prev, ...p }))] as const
}

/** Draggable divider for a side panel; drag updates width live and persists through settings. */
export function Handle({ side, s, upd }: { side: 'side' | 'detail'; s: Settings; upd: (p: Partial<Settings>) => void }) {
  const [drag, setDrag] = useState(false)
  const open = side === 'side' ? s.sideOpen : s.detailOpen
  if (!open) return null
  const w = side === 'side' ? s.sideW : s.detailW
  const start = (e: React.MouseEvent) => {
    e.preventDefault(); setDrag(true)
    const x0 = e.clientX, w0 = w
    const move = (m: MouseEvent) => {
      const d = side === 'side' ? m.clientX - x0 : x0 - m.clientX
      const nw = Math.max(160, Math.min(640, w0 + d))
      upd(side === 'side' ? { sideW: nw } : { detailW: nw })
    }
    const up = () => { setDrag(false); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up) }
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up)
  }
  const style = side === 'side' ? { left: w - 3 } : { right: w - 3 }
  return <div className={'st-handle' + (drag ? ' drag' : '')} style={style} onMouseDown={start} onDoubleClick={() => upd(side === 'side' ? { sideW: DEFAULTS.sideW } : { detailW: DEFAULTS.detailW })} />
}

/** Update state: checks on start (silently) and on demand. Needs a real endpoint and pubkey (set in tauri.conf.json). */
export function useUpdater() {
  const [update, setUpdate] = useState<Update | null>(null)
  const [state, setState] = useState<string>('')
  const run = async (silent: boolean) => {
    if (!silent) setState('Checking...')
    try {
      const u = await check()
      setUpdate(u)
      if (!silent) setState(u ? `Version ${u.version} is available.` : 'You are up to date.')
    } catch (x) { if (!silent) setState('Update check failed: ' + String(x)) }
  }
  const install = async () => {
    if (!update) return
    setState('Downloading...')
    try { await update.downloadAndInstall(); await relaunch() } catch (x) { setState('Install failed: ' + String(x)) }
  }
  useEffect(() => { const t = setTimeout(() => { void run(true) }, 4000); return () => clearTimeout(t) }, [])
  return { update, state, check: run, install }
}

export function UpdateBanner({ u }: { u: ReturnType<typeof useUpdater> }) {
  if (!u.update) return null
  return <div className="st-banner">Githydra {u.update.version} is available.
    <button className="tab" onClick={u.install}>Update and restart</button>
    <span className="faint">{u.state}</span></div>
}

export function SettingsDialog({ s, upd, u, onClose }: { s: Settings; upd: (p: Partial<Settings>) => void; u: ReturnType<typeof useUpdater>; onClose: () => void }) {
  const { toast } = useUi()
  return (
    <Modal title="Settings" onClose={onClose}>
      <div className="st-grid">
        <label>Theme</label>
        <div className="st-themes">{THEMES.map(([id, name]) =>
          <button key={id} className={'st-theme' + (s.theme === id ? ' on' : '')} onClick={() => upd({ theme: id })}>{name}</button>)}</div>
        <label>Font size</label>
        <div><input type="range" min={12} max={18} value={s.fontSize} onChange={e => upd({ fontSize: +e.target.value })} /> {s.fontSize}px</div>
        <label>Graph density</label>
        <select value={s.density} onChange={e => upd({ density: e.target.value as Settings['density'] })}>
          <option value="compact">Compact</option><option value="normal">Normal</option><option value="roomy">Roomy</option>
        </select>
        <label>Lane turns</label>
        <div>
          <select value={s.turns} onChange={e => upd({ turns: e.target.value as Settings['turns'] })}>
            <option value="angle">One angle, borrowing rows</option>
            <option value="curve">Curve every turn, all lanes</option>
          </select>
          <div className="faint">One angle keeps every branch and merge leaving the lane at the same slope, so a wide hop takes the rows it needs and the lane it crosses is hidden until it lands. Curve every turn keeps every lane drawn and bends each turn inside its own row instead; a wide hop becomes a flat sweep, but no right angle is ever drawn.</div>
        </div>
        <label>Map size</label>
        <div>
          <select value={s.mapNodes} onChange={e => upd({ mapNodes: asMapNodes(e.target.value) })}>
            {MAP_LIMITS.map(n => <option key={n} value={n}>{n.toLocaleString()} commits</option>)}
          </select>
          <div className="faint warn">The Map lays out every drawn commit and redraws them as you pan and zoom. A large map can feel sluggish or heat a weak GPU; drop this if it does.</div>
        </div>
        <label>Graph fields</label>
        <div>
          <div className="st-checks">
            {GRAPH_COL_DEFS.map(d => (
              <label key={d.key} className="st-check">
                <input type="checkbox" checked={s.graphFields[d.key]} disabled={ALWAYS_ON.includes(d.key)}
                  onChange={e => upd({ graphFields: { ...s.graphFields, [d.key]: e.target.checked } })} />
                {d.label}
              </label>
            ))}
          </div>
          <div className="faint">Drag the right edge of a column header to resize it, double-click the edge to reset it. Branch / Tag always stays, and a narrow window still hides Author, Changes and SHA so the message keeps its room.</div>
          <button className="link" onClick={() => upd({ graphCols: { ...DEFAULT_COLS }, graphFields: { ...DEFAULT_FIELDS } })}>Reset graph columns and fields</button>
        </div>
        <label>Auto-fetch</label>
        <div>
          <select value={s.autoFetchMin} onChange={e => upd({ autoFetchMin: +e.target.value })}>
            <option value={0}>Off</option>{[1, 5, 10, 30, 60].map(n => <option key={n} value={n}>Every {n} min</option>)}
          </select>
          <div className="faint">Fetches every remote of the open repository. It never asks for a password; failures show next to “Remote”.</div>
        </div>
        <label>Panels</label>
        <div className="faint">Drag the panel edges to resize, double-click an edge to reset. <button className="link" onClick={() => upd({ sideW: DEFAULTS.sideW, detailW: DEFAULTS.detailW, sideOpen: true, detailOpen: true })}>Reset panels</button></div>
        <label>Updates</label>
        <div>
          <button className="tab" onClick={() => u.check(false).catch(x => toast(String(x), 'err'))}>Check for updates</button>
          {u.update && <button className="tab" onClick={u.install}>Install {u.update.version}</button>}
          <div className="faint">{u.state}</div>
        </div>
      </div>
    </Modal>
  )
}
