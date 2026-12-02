/** Local avatars: initials on a colour picked from the name. Nothing is looked up online. */
export const AVATAR_COLORS = 6

export function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}\s._-]/gu, ' ').split(/[\s._-]+/).filter(Boolean)
  if (!words.length) return '?'
  const first = [...words[0]][0]
  const last = words.length > 1 ? [...words[words.length - 1]][0] : ''
  return (first + last).toUpperCase()
}

export function colorIndex(name: string): number {
  let h = 0
  for (const c of name.trim().toLowerCase()) h = (h * 31 + c.codePointAt(0)!) >>> 0
  return h % AVATAR_COLORS
}
