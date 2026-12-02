import { describe, expect, it } from 'vitest'
import { exportSettings, importSettings } from './settingssync'

function store(init: Record<string, string>) {
  const m = new Map(Object.entries(init))
  return { get length() { return m.size }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) }, m }
}

describe('settings sync', () => {
  it('exports only allow-listed keys', () => {
    const out = exportSettings(store({ 'githydra.settings': 's', 'githydra.diff.layout': 'split', 'githydra.editor.custom': 'evil', 'githydra.ai': 'a', other: 'x' }))
    expect(Object.keys(JSON.parse(out).data).sort()).toEqual(['githydra.diff.layout', 'githydra.settings'])
  })
  it('ignores other keys in a tampered file', () => {
    const s = store({})
    expect(importSettings(s, JSON.stringify({ githydra: 1, data: { 'githydra.editor.custom': 'calc', 'githydra.commitOpts': 'x', 'githydra.profiles': '[]' } }))).toBe(1)
    expect([...s.m.keys()]).toEqual(['githydra.profiles'])
  })
  it('rejects foreign files', () => {
    expect(() => importSettings(store({}), '{}')).toThrow()
    expect(() => importSettings(store({}), 'nope')).toThrow()
  })
})
