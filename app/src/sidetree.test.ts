import { describe, expect, it } from 'vitest'
import { buildTree, filterNames } from './sidetree'

describe('buildTree', () => {
  it('nests folders and counts what is inside', () => {
    const t = buildTree(['ui/b', 'main', 'ui/deep/x', 'ai/a', 'ui/a', 'dev'])
    expect(t.map(n => n.name)).toEqual(['dev', 'main', 'ai', 'ui'])
    const ui = t[3]
    expect(ui.folder && ui.count).toBe(3)
    expect(ui.folder && ui.children.map(n => n.name)).toEqual(['a', 'b', 'deep'])
    const deep = ui.folder ? ui.children[2] : null
    expect(deep?.folder && deep.children[0]).toEqual({ folder: false, name: 'x', full: 'ui/deep/x' })
  })
})

describe('filterNames', () => {
  it('matches anywhere, ignoring case', () => expect(filterNames(['UI/Graph', 'main'], 'graph')).toEqual(['UI/Graph']))
})
