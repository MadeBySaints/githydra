import { describe, expect, it } from 'vitest'
import { fileSize } from './cloudstore'

describe('fileSize', () => {
  it('picks a readable unit', () => {
    expect(fileSize(10)).toBe('10 B')
    expect(fileSize(2048)).toBe('2.0 KB')
    expect(fileSize(5 * 1024 * 1024)).toBe('5.0 MB')
  })
})
