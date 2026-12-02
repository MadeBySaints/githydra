import { describe, expect, it } from 'vitest'
import { buildPatch, parseDiff } from './patch'

const diff = `diff --git a/a.txt b/a.txt
index 111..222 100644
--- a/a.txt
+++ b/a.txt
@@ -1,4 +1,4 @@
-one
+ONE
 two
 three
-four
+FOUR
@@ -20,2 +20,2 @@
 x
-y
+Y
`

describe('patch building', () => {
  const d = parseDiff(diff)
  it('parses header and hunks', () => {
    expect(d.hunks).toHaveLength(2)
    expect(d.head[0]).toMatch(/^diff --git/)
    expect(d.hunks[0].lines).toHaveLength(6)
  })
  it('whole hunk keeps only that hunk', () => {
    const p = buildPatch(d, 1, null, false)!
    expect(p).toContain('@@ -20,2 +20,2 @@')
    expect(p).not.toContain('ONE')
    expect(p.endsWith('\n')).toBe(true)
  })
  it('stages only selected lines: others turn into context or drop', () => {
    const p = buildPatch(d, 0, new Set([0, 1]), false)! // only -one/+ONE
    expect(p).toContain('-one\n+ONE')
    expect(p).toContain(' four') // unselected '-four' becomes context
    expect(p).not.toContain('+FOUR') // unselected '+FOUR' dropped
  })
  it('unstage rules are mirrored', () => {
    const p = buildPatch(d, 0, new Set([4, 5]), true)! // only -four/+FOUR
    expect(p).toContain('-four\n+FOUR')
    expect(p).toContain(' ONE') // unselected '+ONE' stays as context
    expect(p).not.toContain('-one') // unselected '-one' dropped
  })
  it('returns null when nothing selected', () => {
    expect(buildPatch(d, 0, new Set([2]), false)).toBeNull()
  })
})
