import { describe, expect, it } from 'vitest'
import { branchPath, joinPath, laneColor, laneX } from './graphshape'

describe('graph geometry', () => {
  it('turns toward the target lane in both directions', () => {
    expect(branchPath(0, 1, 40)).toBe(`M${laneX(0)} 20H${laneX(1) - 9}Q${laneX(1)} 20 ${laneX(1)} 29V40`)
    expect(branchPath(1, 0, 40)).toContain(`H${laneX(0) + 9}`)
    expect(joinPath(2, 0, 30)).toBe(`M${laneX(2)} 0V6Q${laneX(2)} 15 ${laneX(2) - 9} 15H${laneX(0)}`)
  })
  it('cycles the lane colours', () => {
    expect(laneColor(0)).toBe(laneColor(10))
    expect(laneColor(3)).toBe('var(--lane-3)')
  })
})
