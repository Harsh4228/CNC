import { test, expect } from 'bun:test'
import { ALL_FIXTURE_PRESETS, BUILDER_EXAMPLES, CONTROL_PROFILES, CUTTING_RANGES, ER_SIZES, ISO_GROUPS, SOURCES, sourceById, type CuttingTool } from '@/modules/cam/reference'
import { createFixtureSchema } from '@/modules/cam/camFixtures.validation'

test('every reference row names a source that exists and a confidence', () => {
  const rows = [...ALL_FIXTURE_PRESETS, ...ER_SIZES, ...CUTTING_RANGES, ...BUILDER_EXAMPLES, ...CONTROL_PROFILES.flatMap(c => c.standard)]
  for (const r of rows) {
    expect(sourceById(r.source)).toBeDefined()
    expect(['high', 'medium', 'low']).toContain(r.confidence)
  }
})

test('source ids and preset ids are unique; a source without a url says what was checked', () => {
  expect(new Set(SOURCES.map(s => s.id)).size).toBe(SOURCES.length)
  expect(new Set(ALL_FIXTURE_PRESETS.map(p => p.id)).size).toBe(ALL_FIXTURE_PRESETS.length)
  for (const s of SOURCES) expect(s.checked.length).toBeGreaterThan(10)
})

test('published sizes are sensible and match the standard they come from', () => {
  const by = (id: string) => ALL_FIXTURE_PRESETS.find(p => p.id === id)!
  expect(by('sk40-taper').flangeDiaMm).toBe(63.55)
  expect(by('sk50-taper').flangeDiaMm).toBe(97.5)
  expect(by('kitagawa-b212').maxRpm).toBe(3300)
  expect(by('kurt-d810').openingMm).toBe(254)
  for (const c of ALL_FIXTURE_PRESETS.filter(p => p.kind === 'CHUCK')) expect(c.boreMm!).toBeLessThan(c.outerDiaMm! / 2)
  for (const e of ER_SIZES) expect(e.maxClampMm).toBeLessThan(e.colletDiaMm)
})

test('cutting ranges cover every ISO group for every tool and run low to high', () => {
  const tools: CuttingTool[] = ['DRILL_CARBIDE', 'END_MILL_CARBIDE', 'TAP', 'TURN_INSERT']
  for (const t of tools) for (const g of ISO_GROUPS) expect(CUTTING_RANGES.filter(c => c.tool === t && c.group === g).length).toBe(1)
  for (const c of CUTTING_RANGES) {
    expect(c.vcMin).toBeLessThan(c.vcMax)
    if (c.feedMin !== null) expect(c.feedMin).toBeLessThan(c.feedMax!)
  }
})

test('builder examples never map one code to two functions, and standard sets hold the basics', () => {
  for (const b of BUILDER_EXAMPLES) {
    const codes = Object.values(b.codes)
    expect(new Set(codes).size).toBe(codes.length)
  }
  for (const c of CONTROL_PROFILES) for (const code of ['M03', 'M05']) expect(c.standard.some(m => m.code === code)).toBe(true)
})

test('a fixture is created from a reference id or typed, not neither', () => {
  expect(createFixtureSchema.safeParse({ fromReference: 'kitagawa-b212' }).success).toBe(true)
  expect(createFixtureSchema.safeParse({ name: 'My vice', kind: 'VICE', jawWidthMm: '150', openingMm: '' }).success).toBe(true)
  expect(createFixtureSchema.safeParse({ name: 'x' }).success).toBe(false)
  expect(createFixtureSchema.safeParse({ name: 'x', kind: 'TRUCK' }).success).toBe(false)
})

test('steep taper and HSK rows carry the flange and taper length read from the maker tables', () => {
  const by = (id: string) => ALL_FIXTURE_PRESETS.find(p => p.id === id)!
  expect([by('bt30-taper').taperLengthMm, by('bt40-taper').taperLengthMm, by('bt50-taper').taperLengthMm]).toEqual([48.4, 65.4, 101.8])
  expect(by('sk40-taper').threadNote).toBe('M16')
  for (const n of [40, 50, 63, 100]) expect(by(`hsk-a${n}`).flangeDiaMm).toBe(n)
  for (const p of ALL_FIXTURE_PRESETS.filter(x => x.kind === 'HOLDER' && x.id.endsWith('-taper'))) expect(p.flangeDiaMm!).toBeGreaterThan(p.outerDiaMm!)
  expect(by('lang-48305-125').lengthMm).toBe(310)
  expect(by('kitagawa-b210').maxRpm).toBe(4200)
})
