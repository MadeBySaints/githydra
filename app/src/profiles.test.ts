import { describe, expect, it } from 'vitest'
import { parseProfiles, upsert } from './profiles'

describe('profiles', () => {
  it('ignores damaged storage', () => {
    expect(parseProfiles('nope')).toEqual([])
    expect(parseProfiles('[{"label":"a"},{"label":"w","name":"n","email":"e"}]')).toHaveLength(1)
  })
  it('replaces by label and sorts', () => {
    const p = (label: string, name: string) => ({ label, name, email: 'e' })
    expect(upsert([p('work', 'a'), p('home', 'b')], p('work', 'c')).map(x => x.name)).toEqual(['b', 'c'])
  })
})
