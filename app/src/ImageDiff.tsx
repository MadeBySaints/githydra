import { useEffect, useState } from 'react'
import { vx, type Blob } from './api_viewx'
import type { DiffMode } from './Diff'

type Side = Blob | null | undefined
const src = (b: Side) => (b ? `data:${b.mime};base64,${b.base64}` : '')

/** Before / after image comparison with side-by-side, swipe and fade modes. */
export function ImageDiff({ repo, file, mode, sha }: { repo: string; file: string; mode: DiffMode; sha?: string }) {
  const [before, setBefore] = useState<Side>(undefined)
  const [after, setAfter] = useState<Side>(undefined)
  const [view, setView] = useState<'side' | 'swipe' | 'fade'>('side')
  const [pos, setPos] = useState(50)
  const [err, setErr] = useState('')

  useEffect(() => {
    const [b, a] = mode === 'unstaged' ? ['INDEX', 'WORKDIR'] : mode === 'staged' ? ['HEAD', 'INDEX'] : [`${sha}^`, sha ?? 'HEAD']
    let live = true
    setBefore(undefined); setAfter(undefined); setErr('')
    Promise.all([vx.readBlob(repo, b, file), vx.readBlob(repo, a, file)])
      .then(([x, y]) => { if (live) { setBefore(x); setAfter(y) } })
      .catch(e => live && setErr(String(e)))
    return () => { live = false }
  }, [repo, file, mode, sha])

  if (err) return <div className="empty small">{err}</div>
  if (before === undefined || after === undefined) return <div className="empty small">Loading images…</div>
  const kb = (b: Side) => (b ? `${(b.size / 1024).toFixed(1)} KB` : '')
  return (
    <div className="vx-img">
      <div className="vx-img-bar">
        {(['side', 'swipe', 'fade'] as const).map(v => <button key={v} className={'tab' + (view === v ? ' active' : '')} onClick={() => setView(v)}>{v === 'side' ? 'Side by side' : v === 'swipe' ? 'Swipe' : 'Fade'}</button>)}
        {view !== 'side' && <input type="range" min={0} max={100} value={pos} onChange={e => setPos(Number(e.target.value))} />}
      </div>
      {view === 'side' && (
        <div className="vx-img-pair">
          <figure><figcaption>Before {kb(before)}</figcaption>{before ? <img src={src(before)} alt="before" /> : <div className="empty small">Did not exist</div>}</figure>
          <figure><figcaption>After {kb(after)}</figcaption>{after ? <img src={src(after)} alt="after" /> : <div className="empty small">Deleted</div>}</figure>
        </div>
      )}
      {view !== 'side' && (
        <div className="vx-img-stack">
          {before && <img src={src(before)} alt="before" />}
          {after && <img className="vx-img-top" style={view === 'swipe' ? { clipPath: `inset(0 0 0 ${pos}%)` } : { opacity: pos / 100 }} src={src(after)} alt="after" />}
        </div>
      )}
    </div>
  )
}
