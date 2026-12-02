import { describe, expect, it } from 'vitest'
import { compose, parseConflicts } from './Conflict'
import { parseSuggestion } from './conflictai'

describe('parseSuggestion', () => {
  it('reads a reply and defaults to low confidence', () => {
    expect(parseSuggestion('{"resolution":"a\\nb\\n","confidence":"certain"}')).toEqual({ resolution: 'a\nb', confidence: 'low', explanation: '' })
  })
  it('refuses markers and missing text', () => {
    expect(() => parseSuggestion('{"resolution":"<<<<<<< x"}')).toThrow()
    expect(() => parseSuggestion('{"confidence":"high"}')).toThrow()
  })
})

describe('custom resolutions', () => {
  it('are written with the file line endings', () => {
    const segs = parseConflicts('x\r\n<<<<<<< a\r\n1\r\n=======\r\n2\r\n>>>>>>> b\r\ny')
    expect(compose(segs, [{ custom: '3\n4' }], '\r\n')).toBe('x\r\n3\r\n4\r\ny')
  })
})
