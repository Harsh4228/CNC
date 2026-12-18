import { describe, expect, test } from 'bun:test'
import { findFeatures } from '@/modules/cam/features'
import { readStepSolid } from '@/modules/cam/step'
import { drillPrograms, type MillSettings } from '@/modules/cam/mill'
import { styledPrograms } from '@/modules/cam/post'
import { applyFanucStandard, DEFAULT_FANUC_STD } from '@/modules/cam/fanucStd'
import { FANUC_STD_RULES, FANUC_STD_VARIANTS, sourceById } from '@/modules/cam/reference'
import { generateSchema } from '@/modules/cam/cam.validation'
import { flange } from './helpers/stepWriter'

const mill = (dialect: 'FANUC' | 'SIEMENS'): MillSettings => ({
  dialect, programNo: 2000, spot: true, drillSpeed: 60, tapSpeed: 8, safeZ: 50, taps: [{ holeDia: 6.5, name: 'M8', pitch: 1.25, drillDia: 6.8 }],
  endMills: [16, 12, 10, 8, 6, 4], stepDown: 2, stepOver: 0.5, millSpeed: 80, feedPerTooth: 0.04, flutes: 4, allowance: 0.3, maxDrill: 25, face: { on: true, dia: 63, stock: 1 }, rotary: { offset: 0, reverse: false },
})
const part = findFeatures(readStepSolid(flange()))
const programs = drillPrograms(part.holes, mill('FANUC'), 'PI-1729', part.pockets, undefined, 50)
const cutting = (code: string) => code.split('\n').filter(l => /^(G0?[123]|G8\d|G7[46]|X|Y|Z)\b/.test(l) && !/^G0?0 Z/.test(l) && !/^G43/.test(l))

describe('Fanuc standard style', () => {
  test('is off by default: no style and DEFAULT leave the very same array', () => {
    expect(styledPrograms(programs, undefined, { dialect: 'FANUC' })).toBe(programs)
    expect(styledPrograms(programs, 'DEFAULT', { dialect: 'FANUC', fanucStd: { returnWord: 'G30' } })).toBe(programs)
  })
  test('writes the sourced layout and keeps every cutting line byte for byte', () => {
    const out = styledPrograms(programs, 'FANUC_STD', { dialect: 'FANUC' })
    expect(out.length).toBe(programs.length)
    for (const [k, p] of out.entries()) {
      const before = programs[k].code
      expect(p.code).not.toBe(before)
      expect(cutting(p.code)).toEqual(cutting(before))
      expect(p.code).toContain('G17 G21 G40 G49 G80 G90 G94')
      expect(p.code).toMatch(/G90 G54 G00 X\S+ Y\S+/)
      expect(p.code).toMatch(/G43 H\d+ Z\S+ M08/)
      expect(p.code).toMatch(/G49\nG91 G28 Z0\./)
      expect(p.code.trimEnd().endsWith('G91 G28 X0. Y0.\nG90\nM30\n%')).toBe(true)
      expect(p.code).not.toContain('M01\nM30')
    }
  })
  test('writing it twice gives the same text', () => {
    for (const p of programs) {
      const once = applyFanucStandard(p.code)
      expect(applyFanucStandard(once.code).code).toBe(once.code)
    }
  })
  test('the options change only the home lines', () => {
    const code = programs[0].code
    const g30 = applyFanucStandard(code, { returnWord: 'G30', endReturn: 'Z', cancelG49: false, keepStopBeforeEnd: true }).code
    expect(g30).toContain('G91 G30 P2 Z0.')
    expect(g30).not.toContain('G28')
    expect(g30).not.toContain('G49\nG91')
    expect(g30.trimEnd().endsWith('M01\nM30\n%')).toBe(true)
    expect(g30).not.toContain('X0. Y0.\nG90')
    expect(cutting(g30)).toEqual(cutting(code))
  })
  test('Siemens text, other dialects and empty text are not touched', () => {
    const siemens = drillPrograms(part.holes, mill('SIEMENS'), 'PI-1729', part.pockets, undefined, 50)
    expect(styledPrograms(siemens, 'FANUC_STD', { dialect: 'SIEMENS' }).map(p => p.code)).toEqual(siemens.map(p => p.code))
    expect(styledPrograms(programs, 'FANUC_STD', { dialect: 'HAAS' }).length).toBe(programs.length)
    expect(applyFanucStandard('G0 X1').code).toBe('G0 X1')
  })
  test('every rule has known sources; every line written is a rule with a source; variants point to rules', () => {
    const ids = new Set(FANUC_STD_RULES.map(r => r.id))
    expect(ids.size).toBe(FANUC_STD_RULES.length)
    for (const r of FANUC_STD_RULES) for (const s of [r.source, ...(r.alsoSource ?? [])]) expect(sourceById(s)).toBeDefined()
    const written = new Set(FANUC_STD_RULES.filter(r => r.written).map(r => r.id))
    for (const p of programs) for (const id of applyFanucStandard(p.code, DEFAULT_FANUC_STD).rules) expect(written.has(id)).toBe(true)
    for (const v of FANUC_STD_VARIANTS) expect(ids.has(v.rule)).toBe(true)
  })
  test('the request schema takes the options and rejects wrong ones', () => {
    expect(generateSchema.shape.fanucStd.safeParse({ returnWord: 'G30' }).success).toBe(true)
    expect(generateSchema.shape.fanucStd.safeParse({ returnWord: 'G99' }).success).toBe(false)
    expect(generateSchema.shape.style.safeParse('FANUC_STD').success).toBe(true)
  })
})
