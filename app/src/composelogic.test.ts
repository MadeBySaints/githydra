import { describe, expect, it } from 'vitest'
import { assign, parsePlan } from './composelogic'

describe('parsePlan', () => {
  const files = ['a', 'b', 'c']
  it('reads JSON inside chatter and drops unknown or repeated files', () => {
    const r = parsePlan('Sure!\n```json\n[{"message":" one ","files":["a","zz"]},{"message":"two","files":["a","b"]},{"message":"none","files":[]}]\n```', files)
    expect(r).toEqual([{ message: 'one', files: ['a'] }, { message: 'two', files: ['b'] }])
  })
  it('rejects junk', () => {
    expect(() => parsePlan('no json here', files)).toThrow()
    expect(() => parsePlan('[1,2]', files)).toThrow()
  })
})

describe('assign', () => {
  it('moves and removes a file', () => {
    const d = [{ message: 'x', files: ['a'] }, { message: 'y', files: [] }]
    expect(assign(d, 'a', 1).map(x => x.files)).toEqual([[], ['a']])
    expect(assign(d, 'a', -1).map(x => x.files)).toEqual([[], []])
  })
})
