/** The commit box shows summary and description separately but keeps one message string. */
export function splitMessage(msg: string): { summary: string; description: string } {
  const i = msg.indexOf('\n')
  if (i < 0) return { summary: msg, description: '' }
  const rest = msg.slice(i + 1)
  return { summary: msg.slice(0, i), description: rest.startsWith('\n') ? rest.slice(1) : rest }
}

export const joinMessage = (summary: string, description: string) => description ? `${summary}\n\n${description}` : summary

export const SUMMARY_LIMIT = 72

export function commitLabel(o: { amend: boolean; staged: number; unstaged: number; summary: string }): { label: string; ready: boolean } {
  if (o.amend) return { label: 'Amend previous commit', ready: true }
  if (!o.staged) return { label: o.unstaged ? 'Stage changes to commit' : 'Nothing to commit', ready: false }
  if (!o.summary.trim()) return { label: 'Type a message to commit', ready: false }
  return { label: `Commit changes to ${o.staged} file${o.staged === 1 ? '' : 's'}`, ready: true }
}
