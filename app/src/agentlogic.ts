/** Turn "seconds since the session file changed" into a status. */
export function agentState(idle: number | null): { kind: 'active' | 'recent' | 'none'; label: string } {
  if (idle === null) return { kind: 'none', label: 'No Claude Code session' }
  if (idle < 90) return { kind: 'active', label: 'Claude Code active' }
  const label = idle < 3600 ? `${Math.max(1, Math.floor(idle / 60))} min` : idle < 86400 ? `${Math.floor(idle / 3600)} h` : `${Math.floor(idle / 86400)} d`
  return { kind: 'recent', label: `Claude Code idle ${label}` }
}
