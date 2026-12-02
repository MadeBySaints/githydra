import { useMemo, useState } from 'react'
import { aiApi } from './api_ai'
import { AI_SETUP_HINT, configProblem, loadConfig } from './ailogic'
import { parseSuggestion, type Suggestion } from './conflictai'
import { useUi } from './ui'

export type Seg = { text: string } | { ours: string; theirs: string; oursLabel: string; theirsLabel: string }
type Choice = 'ours' | 'theirs' | 'both' | { custom: string }

/** Split a file with git conflict markers into plain text and conflict blocks. diff3 base sections are ignored. */
export const detectEol = (src: string) => (src.includes('\r\n') ? '\r\n' : '\n')

export function parseConflicts(src: string): Seg[] {
  const segs: Seg[] = []
  const eol = detectEol(src)
  const lines = src.split(/\r?\n/)
  let plain: string[] = []
  let i = 0
  const flush = () => { if (plain.length) { segs.push({ text: plain.join(eol) }); plain = [] } }
  while (i < lines.length) {
    const l = lines[i]
    if (l.startsWith('<<<<<<< ') || l === '<<<<<<<') {
      flush()
      const oursLabel = l.slice(8)
      const ours: string[] = [], theirs: string[] = []
      let part: 'ours' | 'base' | 'theirs' = 'ours'
      let theirsLabel = ''
      i++
      for (; i < lines.length; i++) {
        const m = lines[i]
        if (m.startsWith('||||||| ')) { part = 'base'; continue }
        if (m === '=======') { part = 'theirs'; continue }
        if (m.startsWith('>>>>>>> ') || m === '>>>>>>>') { theirsLabel = m.slice(8); break }
        if (part === 'ours') ours.push(m); else if (part === 'theirs') theirs.push(m)
      }
      segs.push({ ours: ours.join(eol), theirs: theirs.join(eol), oursLabel, theirsLabel })
    } else plain.push(l)
    i++
  }
  flush()
  return segs
}

export function compose(segs: Seg[], choices: (Choice | undefined)[], eol = '\n'): string {
  const parts: string[] = []
  let c = 0
  for (const s of segs) {
    if ('text' in s) { parts.push(s.text); continue }
    const ch = choices[c++]
    parts.push(ch === 'ours' ? s.ours : ch === 'theirs' ? s.theirs : typeof ch === 'object' ? ch.custom.split(/\r?\n/).join(eol) : `${s.ours}${eol}${s.theirs}`)
  }
  return parts.join(eol)
}

export function ConflictView({ file, source, onSave, onSide, onClose }: {
  file: string; source: string; onClose: () => void
  onSave: (content: string) => void; onSide: (side: 'ours' | 'theirs') => void
}) {
  const segs = useMemo(() => parseConflicts(source), [source])
  const total = segs.filter(s => 'ours' in s).length
  const [choices, setChoices] = useState<(Choice | undefined)[]>([])
  const { confirm, toast } = useUi()
  const [ideas, setIdeas] = useState<Record<number, Suggestion | 'busy'>>({})
  const suggest = async (i: number, idx: number) => {
    const s = segs[i]
    if (!('ours' in s)) return
    const cfg = loadConfig()
    const problem = configProblem(cfg, await aiApi.keyHas(cfg.provider).catch(() => false))
    if (problem) { toast(`${problem}. ${AI_SETUP_HINT}`, 'err'); return }
    if (!(await confirm(`Send this conflict from ${file}, with some surrounding lines, to your AI provider?`, 'Send'))) return
    const around = (k: number) => { const x = segs[k]; return x && 'text' in x ? x.text : '' }
    setIdeas(p => ({ ...p, [idx]: 'busy' }))
    try {
      const r = await aiApi.conflict(cfg, file, around(i - 1), s.ours, s.theirs, around(i + 1))
      const idea = parseSuggestion(r.text)
      setIdeas(p => ({ ...p, [idx]: idea }))
    } catch (x) { toast(String(x), 'err'); setIdeas(p => { const n = { ...p }; delete n[idx]; return n }) }
  }
  const decided = choices.filter(Boolean).length
  let n = -1
  return (
    <div className="diff">
      <div className="diff-head">
        <b>{file}</b><span className="badge" style={{ color: 'var(--bad)' }}>{total} conflict{total === 1 ? '' : 's'}</span>
        <button className="link" style={{ marginLeft: 12 }} onClick={() => onSide('ours')}>Take all ours</button>
        <button className="link" onClick={() => onSide('theirs')}>Take all theirs</button>
        <button className="btn" style={{ width: 'auto', margin: '0 0 0 auto', padding: '5px 14px' }} disabled={decided < total}
          onClick={() => onSave(compose(segs, choices, detectEol(source)))}>Save & mark resolved ({decided}/{total})</button>
        <button className="tab" onClick={onClose}>Close ×</button>
      </div>
      {segs.map((s, i) => {
        if ('text' in s) return <pre key={i} className="ctx">{s.text}</pre>
        const idx = ++n
        const pick = (c: Choice) => setChoices(p => { const x = [...p]; x[idx] = c; return x })
        const ch = choices[idx]
        return (
          <div key={i} className="conflict">
            <div className={'side ours' + (ch === 'ours' || ch === 'both' ? ' chosen' : '')}>
              <div className="label">Ours · {s.oursLabel}<button className="link" onClick={() => pick('ours')}>Use this</button></div>
              <pre>{s.ours || ' '}</pre>
            </div>
            <div className={'side theirs' + (ch === 'theirs' || ch === 'both' ? ' chosen' : '')}>
              <div className="label">Theirs · {s.theirsLabel}<button className="link" onClick={() => pick('theirs')}>Use this</button></div>
              <pre>{s.theirs || ' '}</pre>
            </div>
            <button className="link both" onClick={() => pick('both')}>Keep both</button>
            <button className="link both" disabled={ideas[idx] === 'busy'} onClick={() => suggest(i, idx)}>{ideas[idx] === 'busy' ? 'Thinking…' : '✨ Suggest a resolution'}</button>
            {(() => {
              const idea = ideas[idx]
              if (!idea || idea === 'busy') return null
              const used = typeof ch === 'object' && ch.custom === idea.resolution
              return <div className={'side idea' + (used ? ' chosen' : '')}>
                <div className="label">Suggestion · <span className={'conf ' + idea.confidence}>{idea.confidence} confidence</span><button className="link" onClick={() => pick({ custom: idea.resolution })}>Use this</button></div>
                <pre>{idea.resolution || '(remove both)'}</pre>{idea.explanation && <div className="faint">{idea.explanation}</div>}
              </div>
            })()}
          </div>
        )
      })}
    </div>
  )
}
