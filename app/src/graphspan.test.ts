import { describe, expect, it } from 'vitest'
import { LANES_PER_ROW, planBranches, planFor, spanLabel, type SpanRow } from './graphspan'

const row = (lane: number, p: Partial<SpanRow> = {}): SpanRow =>
  ({ lane, pass: [], merge_in: [], from_above: false, to_parents: [], ...p })

/** A branch from lane 0 to lane `d`, with rows in between that are a clear run of `d`. */
const jump = (d: number, between: SpanRow[] = []): SpanRow[] => [
  row(0, { to_parents: [d] }),
  ...between,
  row(d, { from_above: true }),
]

const clear = (d: number) => row(1, { pass: [d] })

describe('branch span', () => {
  it('keeps one- and two-lane hops inside their own row', () => {
    for (const span of [1, 2, 3]) {
      const plan = planBranches([row(0, { to_parents: [LANES_PER_ROW] })], span)
      expect(plan.long.size).toBe(0)
      expect(plan.skip.size).toBe(0)
    }
  })

  it('clamps the reach at twice the span, in lanes', () => {
    // span 1: only 2 lanes, so a 3-lane hop keeps the elbow
    expect(planBranches([row(0, { to_parents: [3] })], 1).long.size).toBe(0)
    // span 2 reaches 4
    expect(planBranches(jump(4, [clear(4)]), 2).long.get(0)?.get(4)?.k).toBe(2)
    // span 2 does not reach 5
    expect(planBranches(jump(5, [clear(5)]), 2).long.size).toBe(0)
  })

  it('borrows as many rows as the jump needs, up to the span', () => {
    // 4 lanes needs 2 rows; 6 needs 3; the span caps it
    expect(planBranches(jump(4, [clear(4)]), 3).long.get(0)?.get(4)?.k).toBe(2)
    const six = [clear(6), clear(6)]
    expect(planBranches(jump(6, six), 3).long.get(0)?.get(6)?.k).toBe(3)
    expect(planBranches(jump(6, six), 2).long.size).toBe(0)
  })

  it('leaves the target lane out of the rows the curve crosses', () => {
    const plan = planBranches(jump(4, [clear(4)]), 2)
    expect(plan.skip.get(1)?.has(4)).toBe(true)
    expect(plan.cross.get(1)?.[0]).toMatchObject({ from: 0, to: 4, k: 2, off: 1 })
    // the row it lands on still carries the lane
    expect(plan.skip.get(2)).toBeUndefined()
  })

  it('gives a row back instead of hiding a lane that ends there', () => {
    // lane 4 ends at a commit in the row between, so it cannot be skipped
    const plan = planBranches(jump(4, [row(1, { pass: [4], merge_in: [4] })]), 2)
    expect(plan.long.size).toBe(0)
    expect(plan.skip.size).toBe(0)
  })

  it('refuses to land on a lane that is not there', () => {
    // the row the curve would reach does not carry lane 4 at all
    const plan = planBranches([row(0, { to_parents: [4] }), clear(4), row(2)], 2)
    expect(plan.long.size).toBe(0)
  })

  it('needs the target lane to arrive at the landing commit', () => {
    // lane 4 is the landing commit's lane, but no line arrives there from above
    const plan = planBranches([row(0, { to_parents: [4] }), clear(4), row(4)], 2)
    expect(plan.long.size).toBe(0)
    const arriving = planBranches([row(0, { to_parents: [4] }), clear(4), row(4, { from_above: true })], 2)
    expect(arriving.long.get(0)?.get(4)?.k).toBe(2)
  })

  it('hands each row only what it draws', () => {
    const plan = planBranches(jump(4, [clear(4)]), 2)
    expect(planFor(plan, 0)).toMatchObject({ corners: 'glide' })
    expect(planFor(plan, 0).long?.get(4)?.k).toBe(2)
    expect(planFor(plan, 1).cross?.length).toBe(1)
    expect(planFor(plan, 1).skip?.has(4)).toBe(true)
    expect(planFor(plan, 2)).toEqual({ corners: 'glide' })
    expect(planFor(plan, 0, 'elbow').corners).toBe('elbow')
  })

  it('labels the setting by rows and lanes', () => {
    expect(spanLabel(1)).toBe('1 row · 2 lanes')
    expect(spanLabel(3)).toBe('3 rows · 6 lanes')
    expect(spanLabel(9)).toBe('3 rows · 6 lanes')
  })
})
