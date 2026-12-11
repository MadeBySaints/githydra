import { describe, expect, it } from 'vitest'
import { planBranches, planFor, type SpanRow } from './graphspan'

const row = (lane: number, p: Partial<SpanRow> = {}): SpanRow =>
  ({ lane, pass: [], merge_in: [], from_above: false, to_parents: [], ...p })

/** A branch from lane 0 to lane `d`, with rows in between that are a clear run of `d`. */
const jump = (d: number, between: SpanRow[] = []): SpanRow[] => [
  row(0, { to_parents: [d] }),
  ...between,
  row(d, { from_above: true }),
]

const clear = (d: number) => row(1, { pass: [d] })

describe('branch rows', () => {
  it('keeps a one-lane hop inside its own row', () => {
    expect(planBranches([row(0, { to_parents: [1] })]).long.size).toBe(0)
    expect(planBranches([row(0, { to_parents: [1] })]).skip.size).toBe(0)
  })

  it('borrows the rows a wide hop needs to keep its one angle', () => {
    expect(planBranches(jump(2, [clear(2)])).long.get(0)?.get(2)?.k).toBe(2)
    expect(planBranches(jump(3, [clear(3)])).long.get(0)?.get(3)?.k).toBe(2)
    expect(planBranches(jump(4, [clear(4), clear(4)])).long.get(0)?.get(4)?.k).toBe(3)
  })

  it('reaches a nine-lane merge instead of falling back to a flat elbow', () => {
    const rows = jump(9, Array.from({ length: 4 }, () => clear(9)))
    expect(planBranches(rows).long.get(0)?.get(9)?.k).toBe(5)
  })

  it('leaves the target lane out of the rows the curve crosses', () => {
    const plan = planBranches(jump(4, [clear(4), clear(4)]))
    expect(plan.skip.get(1)?.has(4)).toBe(true)
    expect(plan.skip.get(2)?.has(4)).toBe(true)
    expect(plan.cross.get(1)?.[0]).toMatchObject({ from: 0, to: 4, k: 3, off: 1 })
    expect(plan.cross.get(2)?.[0]).toMatchObject({ off: 2 })
    // the row it lands on still carries the lane
    expect(plan.skip.get(3)).toBeUndefined()
  })

  it('keeps the elbow when the lane ends at a commit in between', () => {
    // lane 4 ends at a commit in the row between, so it cannot be skipped
    const plan = planBranches(jump(4, [row(1, { pass: [4], merge_in: [4] }), clear(4)]))
    expect(plan.long.size).toBe(0)
    expect(plan.skip.size).toBe(0)
  })

  it('refuses to land on a lane that is not there', () => {
    // the row the curve would reach does not carry lane 4 at all
    const plan = planBranches([row(0, { to_parents: [4] }), clear(4), clear(4), row(2)])
    expect(plan.long.size).toBe(0)
  })

  it('needs the target lane to arrive at the landing commit', () => {
    const between = [clear(4), clear(4)]
    expect(planBranches(jump(4, between)).long.get(0)?.get(4)?.k).toBe(3)
    const noArrival = [row(0, { to_parents: [4] }), ...between, row(4)]
    expect(planBranches(noArrival).long.size).toBe(0)
  })

  it('hands each row only what it draws', () => {
    const plan = planBranches(jump(4, [clear(4), clear(4)]))
    expect(planFor(plan, 0)).toMatchObject({ corners: 'glide' })
    expect(planFor(plan, 0).long?.get(4)?.k).toBe(3)
    expect(planFor(plan, 1).cross?.length).toBe(1)
    expect(planFor(plan, 1).skip?.has(4)).toBe(true)
    expect(planFor(plan, 3)).toEqual({ corners: 'glide' })
    expect(planFor(plan, 0, 'elbow').corners).toBe('elbow')
  })
})

describe('curve every turn', () => {
  it('borrows nothing, so no lane is hidden from any row', () => {
    const plan = planBranches(jump(4, [clear(4), clear(4)]), false)
    expect(plan.long.size).toBe(0)
    expect(plan.cross.size).toBe(0)
    expect(plan.skip.size).toBe(0)
    for (let i = 0; i < 4; i++) expect(planFor(plan, i, 'curve').skip).toBeUndefined()
  })
})
