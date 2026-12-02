import { describe, expect, it } from 'vitest'
import { nextPick, squashPlan } from './selection'

const ids = ['e', 'd', 'c', 'b', 'a']

describe('nextPick', () => {
  it('plain click clears', () => expect(nextPick(ids, ['e', 'd'], 'e', 'c', false, false)).toEqual([]))
  it('ctrl adds to the anchor and toggles off', () => {
    expect(nextPick(ids, [], 'e', 'c', true, false)).toEqual(['e', 'c'])
    expect(nextPick(ids, ['e', 'c'], 'e', 'c', true, false)).toEqual(['e'])
  })
  it('shift takes the range in either direction', () => {
    expect(nextPick(ids, [], 'b', 'd', false, true)).toEqual(['d', 'c', 'b'])
  })
})

describe('squashPlan', () => {
  it('folds into the oldest picked commit', () => expect(squashPlan(ids, ['c', 'd', 'b'])).toEqual({ d: 'squash', c: 'squash' }))
  it('refuses gaps, singles and unknown commits', () => {
    expect(squashPlan(ids, ['e', 'c'])).toBeNull()
    expect(squashPlan(ids, ['e'])).toBeNull()
    expect(squashPlan(ids, ['e', 'zz'])).toBeNull()
  })
})
