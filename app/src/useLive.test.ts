import { describe, expect, it } from 'vitest'
import { fetchDue } from './useLive'

describe('fetchDue', () => {
  it('is off at 0', () => expect(fetchDue(1e12, 0, 0)).toBe(false))
  it('waits the full interval', () => {
    expect(fetchDue(299_999, 0, 5)).toBe(false)
    expect(fetchDue(300_000, 0, 5)).toBe(true)
  })
})
