import { describe, expect, it } from 'vitest'
import type { RefLabel } from './api'
import { groupRefs } from './reflogic'

const r = (kind: RefLabel['kind'], name: string, head = false): RefLabel => ({ kind, name, head })

describe('groupRefs', () => {
  it('merges local and remote copies and puts the checked-out branch first', () => {
    const g = groupRefs([r('tag', 'v1'), r('remote', 'origin/feat/x'), r('branch', 'other'), r('branch', 'feat/x', true), r('remote', 'fork/solo')])
    expect(g.map(x => x.name)).toEqual(['feat/x', 'other', 'fork/solo', 'v1'])
    expect(g[0].remotes.map(x => x.name)).toEqual(['origin/feat/x'])
    expect(g[0].head).toBe(true)
    expect([g[2].local, g[3].tag]).toEqual([null, true])
  })
})
