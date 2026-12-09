import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

/** `sub` turns an item into a submenu: clicking it swaps in these items (with a Back entry). */
export type MenuItem = { label: string; run?: () => void; danger?: boolean; sep?: boolean; sub?: MenuItem[]; keep?: boolean } | 'sep'
type AskOpts = { placeholder?: string; initial?: string; ok?: string }

type Ctx = {
  ask: (title: string, opts?: AskOpts) => Promise<string | null>
  confirm: (message: string, ok?: string) => Promise<boolean>
  menu: (e: { clientX: number; clientY: number; preventDefault: () => void }, items: MenuItem[]) => void
  toast: (message: string, kind?: 'ok' | 'err') => void
}
const UiCtx = createContext<Ctx>(null!)
export const useUi = () => useContext(UiCtx)

type Dlg = { title: string; opts: AskOpts; confirm: boolean; resolve: (v: string | null) => void }

export function UiProvider({ children }: { children: ReactNode }) {
  const [dlg, setDlg] = useState<Dlg | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[]; stack: MenuItem[][] } | null>(null)
  const [toast, setToast] = useState<{ message: string; kind: 'ok' | 'err' } | null>(null)
  const timer = useRef<number>(0)

  const ask = useCallback((title: string, opts: AskOpts = {}) => new Promise<string | null>(resolve => setDlg({ title, opts, confirm: false, resolve })), [])
  const confirm = useCallback((message: string, ok = 'Confirm') => new Promise<boolean>(resolve =>
    setDlg({ title: message, opts: { ok }, confirm: true, resolve: v => resolve(v !== null) })), [])
  const showMenu = useCallback<Ctx['menu']>((e, items) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, items, stack: [] }) }, [])
  const showToast = useCallback((message: string, kind: 'ok' | 'err' = 'ok') => {
    setToast({ message, kind })
    window.clearTimeout(timer.current)
    if (kind === 'ok') timer.current = window.setTimeout(() => setToast(null), 3500)
  }, [])

  useEffect(() => {
    const close = () => setMenu(null)
    window.addEventListener('click', close); window.addEventListener('blur', close)
    return () => { window.removeEventListener('click', close); window.removeEventListener('blur', close) }
  }, [])

  return (
    <UiCtx.Provider value={{ ask, confirm, menu: showMenu, toast: showToast }}>
      {children}
      {dlg && <Dialog dlg={dlg} close={() => setDlg(null)} />}
      {menu && (() => {
        const current = menu.stack.length ? menu.stack[menu.stack.length - 1] : menu.items
        const rows = menu.stack.length ? [{ label: '‹ Back', keep: true, run: () => setMenu(m => m && { ...m, stack: m.stack.slice(0, -1) }) }, 'sep' as const, ...current] : current
        return (
          <div className="menu" style={{ left: Math.min(menu.x, window.innerWidth - 220), top: Math.min(menu.y, window.innerHeight - rows.length * 30 - 16) }} onClick={e => e.stopPropagation()}>
            {rows.map((it, i) => it === 'sep' ? <div key={i} className="menu-sep" /> :
              <div key={i} className={'menu-item' + (it.danger ? ' danger' : '')} onClick={() => {
                if (it.sub) { setMenu(m => m && { ...m, stack: [...m.stack, it.sub!] }); return }
                if (!it.keep) setMenu(null)
                it.run?.()
              }}>{it.label}{it.sub ? <span className="menu-more">›</span> : null}</div>)}
          </div>
        )
      })()}
      {toast && <div className={'toast ' + toast.kind} onClick={() => setToast(null)}><pre>{toast.message}</pre></div>}
    </UiCtx.Provider>
  )
}

function Dialog({ dlg, close }: { dlg: Dlg; close: () => void }) {
  const [v, setV] = useState(dlg.opts.initial ?? '')
  const done = (val: string | null) => { dlg.resolve(val); close() }
  return (
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && done(null)}>
      <form className="modal" role="dialog" aria-modal="true" aria-label={dlg.title} onSubmit={e => { e.preventDefault(); done(dlg.confirm ? '' : v.trim() || null) }}>
        <h3>{dlg.title}</h3>
        {!dlg.confirm && <input autoFocus value={v} placeholder={dlg.opts.placeholder} onChange={e => setV(e.target.value)} onKeyDown={e => e.key === 'Escape' && done(null)} />}
        <div className="row">
          <button type="button" className="tab" onClick={() => done(null)}>Cancel</button>
          <button type="submit" autoFocus={dlg.confirm} className="btn" style={{ width: 'auto', margin: 0, padding: '7px 18px' }}>{dlg.opts.ok ?? 'OK'}</button>
        </div>
      </form>
    </div>
  )
}

export function Modal({ title, onClose, wide, children }: { title: string; onClose: () => void; wide?: boolean; children: ReactNode }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose])
  return (
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className={'modal' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head"><h3>{title}</h3><button className="link" onClick={onClose}>✕</button></div>
        {children}
      </div>
    </div>
  )
}
