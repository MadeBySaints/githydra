import { describe, expect, it } from 'vitest'
import { agentState } from './agentlogic'

describe('agentState', () => {
  it('distinguishes none, active and idle', () => {
    expect(agentState(null).kind).toBe('none')
    expect(agentState(5).kind).toBe('active')
    expect(agentState(120).label).toBe('Claude Code idle 2 min')
    expect(agentState(7200).label).toBe('Claude Code idle 2 h')
  })
})
