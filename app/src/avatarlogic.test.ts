import { describe, expect, it } from 'vitest'
import { AVATAR_COLORS, colorIndex, initials } from './avatarlogic'

describe('initials', () => {
  it('uses first and last word', () => expect(initials('Ada King Lovelace')).toBe('AL'))
  it('handles single names, logins and emptiness', () => {
    expect(initials('madebysaints')).toBe('M')
    expect(initials('jane.doe')).toBe('JD')
    expect(initials('  ')).toBe('?')
    expect(initials('dependabot[bot]')).toBe('DB')
  })
})

describe('colorIndex', () => {
  it('is stable, ignores case and stays in range', () => {
    expect(colorIndex('Ada')).toBe(colorIndex('ada '))
    for (const n of ['a', 'zed', 'Ünal', '']) expect(colorIndex(n)).toBeLessThan(AVATAR_COLORS)
  })
})
