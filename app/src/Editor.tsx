import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import { vx } from './api_viewx'
import { useUi } from './ui'

/** Minimal working-tree file editor: textarea with a synced line-number gutter, Tab inserts spaces, Ctrl+S saves. */
export function Editor({ repo, file, onClose, onSaved }: { repo: string; file: string; onClose: () => void; onSaved: (staged: boolean) => void }) {
  const [text, setText] = useState<string | null>(null)
  const [orig, setOrig] = useState('')
  const [err, setErr] = useState('')
  const gut = useRef<HTMLDivElement>(null)
  const { confirm } = useUi()

  useEffect(() => {
    api.readFile(repo, file).then(t => { setText(t); setOrig(t) }).catch(e => setErr(String(e)))
  }, [repo, file])

  if (err) return <div className="empty small">Cannot edit this file: {err} <button className="link" onClick={onClose}>Back</button></div>
  if (text === null) return <div className="empty small">Loading…</div>
  const dirty = text !== orig
  const lines = text.split('\n').length
  const save = async (stage: boolean) => {
    try { await vx.writeText(repo, file, text, stage); setOrig(text); onSaved(stage) } catch (x) { setErr(String(x)) }
  }
  return (
    <div className="vx-editor">
      <div className="vx-editor-bar">
        <b>Editing {file}</b>{dirty && <span className="badge">unsaved</span>}
        <span className="spacer" />
        <button className="link" disabled={!dirty} onClick={() => save(false)}>Save</button>
        <button className="link" onClick={() => save(true)}>{dirty ? 'Save & stage' : 'Stage'}</button>
        <button className="link" onClick={async () => { if (!dirty || await confirm('Discard unsaved edits?', 'Discard')) onClose() }}>Close</button>
      </div>
      <div className="vx-editor-body">
        <div className="vx-gutter" ref={gut} aria-hidden>{Array.from({ length: lines }, (_, i) => i + 1).join('\n')}</div>
        <textarea spellCheck={false} wrap="off" value={text} autoFocus
          onChange={e => setText(e.target.value)}
          onScroll={e => { if (gut.current) gut.current.scrollTop = e.currentTarget.scrollTop }}
          onKeyDown={e => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(false) }
            else if (e.key === 'Tab') {
              e.preventDefault()
              const t = e.currentTarget, s = t.selectionStart
              setText(text.slice(0, s) + '  ' + text.slice(t.selectionEnd))
              requestAnimationFrame(() => { t.selectionStart = t.selectionEnd = s + 2 })
            }
          }} />
      </div>
    </div>
  )
}
