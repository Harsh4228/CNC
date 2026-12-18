// Run: bun test tests/itemManufacturing.test.ts   (from apps/api) — the item's "Make it" strip rules (no database)
import { test, expect } from 'bun:test'
import { deriveManufacturing, type ItemFacts, type OpFacts } from '../src/modules/master/itemManufacturingStatus'

const op = (o: Partial<OpFacts> = {}): OpFacts => ({
  id: 'o1', sequence: 10, name: 'Turning', machine: 'CNC 1', setupTimeMin: 30, cycleTimeMin: 2, programId: null, versionId: null,
  version: null, state: 'NONE', setupCount: 0, setupApproved: false, simulation: null, instructionReleased: false, ...o,
})
const facts = (f: Partial<ItemFacts> = {}): ItemFacts => ({
  hasDrawing: true, hasModel: true, drawingApproved: true, dimensions: 5, unverifiedDimensions: 0, hasRouting: true,
  routingApproved: true, routingNeedsReview: false, ops: [op()], itemReleased: false, materialOk: true, ...f,
})
const status = (f: ItemFacts, key: string) => deriveManufacturing(f).steps.find(s => s.key === key)!.status

test('empty item: model blocked until a drawing exists, everything else waits', () => {
  const r = deriveManufacturing(facts({ hasDrawing: false, hasModel: false, hasRouting: false, ops: [], dimensions: 0, drawingApproved: false, routingApproved: false, materialOk: false }))
  expect(r.steps.map(s => s.status)).toEqual(['blocked', 'missing', 'missing', 'blocked', 'blocked', 'blocked', 'blocked', 'blocked'])
  expect(r.chip).toBe('NEEDS_MODEL')
  expect(r.warnings).toContain('No 3D model: setups, programs and times cannot be worked out from it')
})

test('drawing present but no model: model step is missing with the upload hint', () => {
  const r = deriveManufacturing(facts({ hasModel: false }))
  expect(r.steps[0]).toMatchObject({ status: 'missing', detail: 'Upload the STEP file' })
})

test('unverified dimensions keep the drawing step in progress', () => {
  expect(status(facts({ unverifiedDimensions: 2 }), 'drawing')).toBe('active')
  expect(status(facts(), 'drawing')).toBe('done')
})

test('routing needing review is not done and is warned about', () => {
  const r = deriveManufacturing(facts({ routingNeedsReview: true }))
  expect(r.steps.find(s => s.key === 'routing')!.status).toBe('active')
  expect(r.warnings).toContain('Drawing changed since the routing was made')
  expect(r.steps.find(s => s.key === 'release')!.status).toBe('blocked')
})

test('programs: none → missing, some → active, all → done; later steps wait for a program', () => {
  expect(status(facts(), 'programs')).toBe('missing')
  expect(status(facts(), 'simulation')).toBe('blocked')
  const two = [op({ id: 'a', state: 'DRAFT' }), op({ id: 'b' })]
  expect(status(facts({ ops: two }), 'programs')).toBe('active')
  expect(status(facts({ ops: two }), 'simulation')).toBe('missing')
  expect(status(facts({ ops: [op({ state: 'DRAFT' })] }), 'programs')).toBe('done')
})

test('failed simulation is active with a warning, passed is done', () => {
  const failed = facts({ ops: [op({ state: 'DRAFT', simulation: 'FAIL' })] })
  expect(status(failed, 'simulation')).toBe('active')
  expect(deriveManufacturing(failed).warnings).toContain('A program failed simulation')
  expect(status(facts({ ops: [op({ state: 'DRAFT', simulation: 'PASS' })] }), 'simulation')).toBe('done')
})

test('prove-out counts proven and released versions', () => {
  expect(status(facts({ ops: [op({ state: 'PROVEN' })] }), 'proveout')).toBe('done')
  expect(status(facts({ ops: [op({ state: 'RELEASED' })] }), 'proveout')).toBe('done')
  expect(status(facts({ ops: [op({ state: 'DRAFT' })] }), 'proveout')).toBe('missing')
})

test('a released work instruction covers a step without a program', () => {
  const f = facts({ ops: [op({ instructionReleased: true })] })
  expect(status(f, 'programs')).toBe('done')
})

test('fully prepared item: release is active, then done; list chip follows', () => {
  const ready = facts({ ops: [op({ state: 'RELEASED', setupCount: 2, setupApproved: true, simulation: 'PASS' })] })
  expect(deriveManufacturing(ready).steps.every(s => s.status === 'done' || s.key === 'release')).toBe(true)
  expect(status(ready, 'release')).toBe('active')
  expect(deriveManufacturing(ready).chip).toBe('IN_PREPARATION')
  const released = facts({ ...ready, itemReleased: true })
  expect(status(released, 'release')).toBe('done')
  expect(deriveManufacturing(released).chip).toBe('READY')
})

test('chip: no programs → Needs program; no routing → Needs routing', () => {
  expect(deriveManufacturing(facts()).chip).toBe('NEEDS_PROGRAM')
  expect(deriveManufacturing(facts({ hasRouting: false, ops: [] })).chip).toBe('NEEDS_ROUTING')
})

test('routing with only hand work needs no model or programs', () => {
  const r = deriveManufacturing(facts({ hasModel: false, ops: [] }))
  expect(r.steps.find(s => s.key === 'programs')!.status).toBe('done')
  expect(r.chip).toBe('IN_PREPARATION')
})
