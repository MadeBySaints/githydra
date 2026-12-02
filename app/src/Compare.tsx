import { useEffect, useState } from 'react'
import { ago, type CommitRow } from './api'
import { hist, type Comparison } from './api_history'
import { DiffView } from './Diff'
import { useUi } from './ui'

export type CompareSide = { rev: string; label: string }

/** Side-by-side summary of two commits or branches: the commits unique to each, and the files that differ. */
export function CompareView({ path, a: first, b: second, onSelect, onClose }: { path: string; a: CompareSide; b: CompareSide; onSelect: (sha: string) => void; onClose: () => void }) {
  const { toast } = useUi()
  const [[a, b], setSides] = useState([first, second])
  const [data, setData] = useState<Comparison | null>(null)
  const [diff, setDiff] = useState<{ file: string; text: string } | null>(null)
  useEffect(() => {
    let dead = false
    setData(null); setDiff(null)
    hist.compare(path, a.rev, b.rev).then(d => { if (!dead) setData(d) }, x => toast(String(x), 'err'))
    return () => { dead = true }
  }, [path, a.rev, b.rev]) // eslint-disable-line react-hooks/exhaustive-deps
  const open = (file: string) => hist.compareFile(path, a.rev, b.rev, file).then(text => setDiff({ file, text }), x => toast(String(x), 'err'))
  if (diff) return <DiffView title={`${diff.file} · ${a.label} → ${b.label}`} text={diff.text} mode="commit" onClose={() => setDiff(null)} />
  const list = (title: string, rows: CommitRow[]) => (
    <div className="cmp-col">
      <h4>Only in {title} ({rows.length}{rows.length >= 500 ? '+' : ''})</h4>
      {rows.length === 0 && <div className="faint">Nothing</div>}
      {rows.map(r => <div key={r.id} className="cmp-commit" onClick={() => onSelect(r.id)} title={`${r.author} · ${ago(r.time)}`}><code>{r.short}</code><span className="ellipsis">{r.summary}</span></div>)}
    </div>
  )
  return (
    <div className="diff">
      <div className="diff-head">
        <b>Compare {a.label} → {b.label}</b>
        <button className="link" style={{ marginLeft: 12 }} onClick={() => setSides([b, a])}>⇄ Swap</button>
        <button className="tab" style={{ marginLeft: 'auto' }} onClick={onClose}>Close ×</button>
      </div>
      {!data ? <div className="empty small">Comparing…</div> : <>
        <div className="cmp-cols">{list(a.label, data.only_a)}{list(b.label, data.only_b)}</div>
        <h4 className="cmp-title">{data.files.length} file{data.files.length === 1 ? '' : 's'} differ</h4>
        {data.files.map(f => <div key={f.path} className="file" onClick={() => open(f.path)}><span className="fname">{f.path}</span><span className="stat"><i className="p">+{f.additions}</i> <i className="n">−{f.deletions}</i></span></div>)}
      </>}
    </div>
  )
}
