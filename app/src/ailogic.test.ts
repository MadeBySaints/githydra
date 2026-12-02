import { describe, expect, it } from 'vitest'
import { configProblem, defaultConfig, parseConfig, providerDefault } from './ailogic'

describe('ailogic', () => {
  it('defaults and parses', () => {
    expect(defaultConfig().model).toBe('claude-sonnet-5-5')
    expect(parseConfig(null)).toEqual(defaultConfig())
    expect(parseConfig('{bad')).toEqual(defaultConfig())
    const c = parseConfig('{"provider":"openai","model":" gpt-x ","baseUrl":"","conventional":true}')
    expect(c).toMatchObject({ provider: 'openai', model: 'gpt-x', conventional: true })
    expect(parseConfig('{"provider":"zzz"}').provider).toBe('anthropic')
    expect(parseConfig('{"provider":"gemini","model":""}').model).toBe(providerDefault('gemini'))
  })
  it('reports what is missing', () => {
    const c = defaultConfig()
    expect(configProblem(c, false)).toMatch(/key/)
    expect(configProblem(c, true)).toBe('')
    expect(configProblem({ ...c, provider: 'custom', model: 'llama3' }, false)).toMatch(/base URL/)
    expect(configProblem({ ...c, provider: 'custom', model: 'llama3', baseUrl: 'http://localhost:11434/v1' }, false)).toBe('')
    expect(configProblem({ ...c, model: ' ' }, true)).toMatch(/model/)
  })
})
