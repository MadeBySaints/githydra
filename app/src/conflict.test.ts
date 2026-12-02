import { describe, expect, it } from 'vitest'
import { compose, detectEol, parseConflicts } from './Conflict'

const src = `top
<<<<<<< HEAD
mine
=======
yours
>>>>>>> feature
middle
<<<<<<< HEAD
a
||||||| base
orig
=======
b
>>>>>>> feature
end`

describe('conflict parsing', () => {
  const segs = parseConflicts(src)
  it('finds plain text and two conflicts, ignoring diff3 base', () => {
    expect(segs).toHaveLength(5)
    expect(segs[1]).toMatchObject({ ours: 'mine', theirs: 'yours', oursLabel: 'HEAD', theirsLabel: 'feature' })
    expect(segs[3]).toMatchObject({ ours: 'a', theirs: 'b' })
  })
  it('composes resolutions with no markers left', () => {
    expect(compose(segs, ['ours', 'theirs'])).toBe('top\nmine\nmiddle\nb\nend')
    expect(compose(segs, ['both', 'ours'])).toBe('top\nmine\nyours\nmiddle\na\nend')
    expect(compose(segs, ['theirs', 'both'])).not.toMatch(/<<<<|>>>>|====/)
  })
  it('handles CRLF files and keeps CRLF in the result', () => {
    const crlf = src.replace(/\n/g, '\r\n')
    const c = parseConflicts(crlf)
    expect(c[1]).toMatchObject({ ours: 'mine', theirs: 'yours', oursLabel: 'HEAD', theirsLabel: 'feature' })
    const out = compose(c, ['theirs', 'ours'], detectEol(crlf))
    expect(out).toBe('top\r\nyours\r\nmiddle\r\na\r\nend')
  })
})
