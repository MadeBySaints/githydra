import type { CommitStat } from './api_viewx'
import { statBar } from './statlogic'

export function StatCell({ s }: { s?: CommitStat }) {
  if (!s) return <span className="stat-cell" />
  const [a, d] = statBar(s.additions, s.deletions)
  return (
    <span className="stat-cell" title={`${s.files} file${s.files === 1 ? '' : 's'} changed · +${s.additions} −${s.deletions}`}>
      <b>{s.files}</b><span className="stat-bar"><i className="p" style={{ width: a }} /><i className="n" style={{ width: d }} /></span>
    </span>
  )
}
