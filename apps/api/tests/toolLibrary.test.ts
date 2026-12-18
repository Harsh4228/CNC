// Run: bun test tests/toolLibrary.test.ts   (from apps/api) — pure logic only, no database
import { test, expect } from 'bun:test'
import { rpmFor, suggest, worst, type LibraryTool } from '@/modules/cam/toolLibrary'
import { createToolSchema, suggestSchema } from '@/modules/cam/camTools.validation'

const mill: LibraryTool = {
  kind: 'END_MILL', diameterMm: 10, flutes: 4, cornerRadiusMm: 0, tipDiameterMm: null, stickOutMm: 30,
  holder: { name: 'ER32', gaugeLengthMm: 80, diameterMm: 50, maxRpm: 8000 },
  cuttingData: [{ group: 'P', vcMPerMin: 120, feedPerToothMm: 0.05 }, { group: 'N', vcMPerMin: 400, feedPerToothMm: 0.08 }],
}

test('rpm from surface speed', () => { expect(Math.round(rpmFor(120, 10))).toBe(3820) })

test('steel: speed and feed from cutting data', () => {
  const r = suggest(mill, { materialGroup: 'P' })
  expect(r.rpm).toBe(3820)
  expect(r.feedMmPerMin).toBeCloseTo(0.05 * 4 * 3820, 0)
  expect(r.rpmLimited).toBe(false)
})

test('speed is capped at the holder limit and says so', () => {
  const r = suggest(mill, { materialGroup: 'N' })
  expect(r.rpm).toBe(8000)
  expect(r.rpmLimited).toBe(true)
  expect(r.checks.some(c => c.level === 'warn' && c.text.includes('8000'))).toBe(true)
})

test('machine limit lower than holder limit wins', () => {
  expect(suggest({ ...mill, machineMaxRpm: 6000 }, { materialGroup: 'N' }).rpm).toBe(6000)
})

test('missing cutting data for the group is a plain warning, not a crash', () => {
  const r = suggest(mill, { materialGroup: 'S' })
  expect(r.rpm).toBeNull()
  expect(worst(r.checks)).toBe('warn')
})

test('reach: deepest cut beyond stick-out is an error', () => {
  expect(worst(suggest(mill, { materialGroup: 'P', deepestCutMm: 40 }).checks)).toBe('error')
  expect(worst(suggest(mill, { materialGroup: 'P', deepestCutMm: 29 }).checks)).toBe('warn')
  expect(worst(suggest(mill, { materialGroup: 'P', deepestCutMm: 20 }).checks)).toBe('ok')
})

test('pocket narrower than the cutter is an error', () => {
  expect(worst(suggest(mill, { materialGroup: 'P', featureKind: 'POCKET', featureMm: 8 }).checks)).toBe('error')
  expect(worst(suggest(mill, { materialGroup: 'P', featureKind: 'POCKET', featureMm: 20 }).checks)).toBe('ok')
})

test('drill must match the hole', () => {
  const drill: LibraryTool = { ...mill, kind: 'DRILL', diameterMm: 8.5, flutes: 2, cuttingData: [{ group: 'P', vcMPerMin: 60, feedPerRevMm: 0.12 }] }
  expect(worst(suggest(drill, { materialGroup: 'P', featureKind: 'HOLE', featureMm: 8.5 }).checks)).toBe('ok')
  expect(worst(suggest(drill, { materialGroup: 'P', featureKind: 'HOLE', featureMm: 10 }).checks)).toBe('warn')
  expect(suggest(drill, { materialGroup: 'P' }).feedPerRevMm).toBe(0.12)
})

test('turning tool takes its speed from the part diameter', () => {
  const t: LibraryTool = { ...mill, kind: 'TURN_INSERT', diameterMm: null, cuttingData: [{ group: 'P', vcMPerMin: 200, feedPerRevMm: 0.25 }] }
  expect(suggest(t, { materialGroup: 'P' }).rpm).toBeNull()
  const r = suggest(t, { materialGroup: 'P' }, 50)
  expect(r.rpm).toBe(1273)
  expect(r.feedMmPerMin).toBeCloseTo(0.25 * 1273, 0)
})

test('validation: blanks become null, duplicate groups refused', () => {
  const id = '11111111-1111-4111-8111-111111111111'
  const ok = createToolSchema.parse({ toolId: id, kind: 'DRILL', diameterMm: '8.5', flutes: '', holderId: '', cuttingData: [] })
  expect(ok.flutes).toBeNull()
  expect(ok.diameterMm).toBe(8.5)
  expect(() => createToolSchema.parse({ toolId: id, kind: 'DRILL', cuttingData: [{ group: 'P', vcMPerMin: 50 }, { group: 'P', vcMPerMin: 60 }] })).toThrow()
  expect(() => createToolSchema.parse({ toolId: id, kind: 'HAMMER' })).toThrow()
  expect(() => suggestSchema.parse({ materialGroup: 'X' })).toThrow()
})
