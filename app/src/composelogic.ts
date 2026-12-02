export type Draft = { message: string; files: string[] }

/** Pull the first JSON value starting with `open` out of a model reply. */
export function extractJson(text: string, open: '[' | '{'): unknown {
  const close = open === '[' ? ']' : '}'
  const a = text.indexOf(open), b = text.lastIndexOf(close)
  if (a < 0 || b <= a) throw new Error('The AI reply was not in the expected format. Try again.')
  try { return JSON.parse(text.slice(a, b + 1)) } catch { throw new Error('The AI reply was not valid JSON. Try again.') }
}

/** Turn a reply into commit drafts. Unknown or repeated files are dropped; they simply stay unassigned. */
export function parsePlan(text: string, files: string[]): Draft[] {
  const v = extractJson(text, '[')
  const left = new Set(files)
  const out: Draft[] = []
  for (const g of Array.isArray(v) ? v : []) {
    if (!g || typeof g.message !== 'string' || !Array.isArray(g.files)) continue
    const mine = g.files.filter((f: unknown): f is string => typeof f === 'string' && left.delete(f))
    if (mine.length && g.message.trim()) out.push({ message: g.message.trim(), files: mine })
  }
  if (!out.length) throw new Error('The AI reply contained no usable commits.')
  return out
}

/** Move a file into draft `to` (-1: leave it uncommitted). */
export const assign = (drafts: Draft[], file: string, to: number): Draft[] =>
  drafts.map((d, i) => {
    const without = d.files.filter(f => f !== file)
    return { ...d, files: i === to ? [...without, file] : without }
  })
