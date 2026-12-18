import { describe, expect, test } from 'bun:test'
import { findFeatures } from '@/modules/cam/features'
import { readStepSolid } from '@/modules/cam/step'
import { lathePrograms, type LatheSettings } from '@/modules/cam/lathe'
import { drillPrograms, type MillSettings } from '@/modules/cam/mill'
import { DialectError, programExtension, translateProgram, type Targets } from '@/modules/cam/dialects'
import { styledPrograms, restyleProgram, SHOP_STYLE, tokenize } from '@/modules/cam/post'
import { defaultGenerateInput } from '@/modules/cam/cam.defaults'
import { generateSchema } from '@/modules/cam/cam.validation'
import { flange } from './helpers/stepWriter'

const lathe: LatheSettings = {
  stockDia: null, stockPerSide: 2, preHoleDia: null, depthOfCut: 1, retract: 0.5, finishX: 0.5, finishZ: 0.15,
  roughFeed: 0.25, finishFeed: 0.12, cuttingSpeed: 150, maxRpm: 800, maxSpeedCode: 'G92', home: 'G30', noseComp: true, programNo: 1000,
  tools: { roughOd: 'T0101', finishOd: 'T0505', roughBore: 'T0303', finishBore: 'T0707', grooveOd: 'T0909', grooveBore: 'T1010', threadOd: 'T1111', threadBore: 'T1212' },
  groove: { cut: true, width: 3, feed: 0.06, peck: 2, reach: 10 }, threads: [], threadSpeed: 80,
} as LatheSettings
const mill = (taps: MillSettings['taps']): MillSettings => ({
  dialect: 'FANUC', programNo: 2000, spot: true, drillSpeed: 60, tapSpeed: 8, safeZ: 50, taps,
  endMills: [16, 12, 10, 8, 6, 4], stepDown: 2, stepOver: 0.5, millSpeed: 80, feedPerTooth: 0.04, flutes: 4, allowance: 0.3, maxDrill: 25, face: { on: true, dia: 63, stock: 1 }, rotary: { offset: 0, reverse: false },
})
const none = { outer: new Map<number, number>(), inner: new Map<number, number>() }
const part = findFeatures(readStepSolid(flange()))
const tap = [{ holeDia: 6.5, name: 'M8', pitch: 1.25, drillDia: 6.8 }]
const withTap = drillPrograms(part.holes, mill(tap), 'PI-1729', part.pockets, undefined, 50).map(p => p.code)
const noTap = drillPrograms(part.holes, mill([]), 'PI-1729', part.pockets, undefined, 50).map(p => p.code)
const latheCode = lathePrograms(part, lathe, none, 'PI-1729').map(p => p.code)
const latheNoComp = lathePrograms(part, { ...lathe, noseComp: false }, none, 'PI-1729').map(p => p.code)

const T = (mill: Targets['mill']): Targets => ({ mill })
const words = (code: string, letters: string) => code.split(/\r?\n/).flatMap(l => tokenize(l).filter(t => t.t === 'word'))
  .filter(t => t.t === 'word' && letters.includes(t.letter)).map(t => (t.t === 'word' ? `${t.letter}${Number(t.num)}` : ''))
const refused = (fn: () => unknown) => { try { fn() } catch (e) { return e instanceof DialectError ? e.message : `OTHER ${(e as Error).message}` } return null }

describe('Haas mill', () => {
  const out = withTap.map(c => translateProgram(c, 'FANUC_MILL', T('HAAS')))
  test('rigid tapping has no M29: the speed stays and G84 switches the spindle on', () => {
    expect(withTap.join('\n')).toContain('M29 S374')
    expect(out.join('\n')).not.toContain('M29')
    const lines = out[0].split('\n')
    const at = lines.indexOf('S374')
    expect(lines[at - 1]).toBe('G43 Z50. H4 M08')
    expect(lines[at + 1]).toBe('G98 G84 X28.284 Y28.284 Z-33.125 R-22. F467.5')
  })
  test('every X Y Z R F S T H word is as it was', () => {
    for (let i = 0; i < out.length; i++) expect(words(out[i], 'XYZRFSTHQ')).toEqual(words(withTap[i], 'XYZRFSTHQ'))
  })
  test('the program is % ... O number ... % like the workbook, with one M code per block', () => {
    const lines = out[0].split('\n')
    expect(lines[0]).toBe('%')
    expect(lines.at(-1)).toBe('%')
    expect(lines[1]).toMatch(/^O2000 /)
    for (const l of lines) expect(l.split(' ').filter(w => /^M\d/.test(w)).length).toBeLessThanOrEqual(1)
  })
  test('the dwell of G82 and G76 is in seconds', () => {
    const p = ['%', 'O1 (X)', 'G98 G82 X1. Y2. Z-5. R2. P500 F100', 'G98 G82 X1. Y2. Z-5. R2. P0 F100', 'G98 G76 X1. Y2. Z-5. R2. Q0.5 P1250 F100', 'M30', '%'].join('\n')
    expect(translateProgram(p, 'FANUC_MILL', T('HAAS')).split('\n').slice(2, 5)).toEqual(['G98 G82 X1. Y2. Z-5. R2. P0.5 F100', 'G98 G82 X1. Y2. Z-5. R2. P0 F100', 'G98 G76 X1. Y2. Z-5. R2. Q0.5 P1.25 F100'])
  })
  test('two M codes in one block are refused', () => {
    expect(refused(() => translateProgram('%\nO1 (X)\nG00 Z50. M09 M05\nM30\n%', 'FANUC_MILL', T('HAAS')))).toContain('one M code')
  })
  test('the Siemens text is not touched', () => {
    expect(translateProgram('G0 X1.', 'SIEMENS_MILL', T('HAAS'))).toBe('G0 X1.')
  })
})

describe('Haas lathe', () => {
  const [a] = latheNoComp.map(c => translateProgram(c, 'LATHE', { lathe: 'HAAS' }))
  test('G50 is the speed limit, G28 the home move, G92 is gone', () => {
    expect(a).not.toContain('G92')
    expect(a).not.toContain('G30')
    expect(a).toContain('G50 S800')
    expect(a).toContain('G28 U0. W0.')
  })
  test('G71 and G72 are one block with D', () => {
    expect(a).toContain('G71 P100 Q199 U0.5 W0.15 D1. F0.25')
    expect(a).toContain('G72 P10 Q19 U0. W0.15 D1. F0.25')
    expect(a).not.toContain('G71 U1. R0.5')
    expect(a).toContain('(HAAS G71: DEPTH OF CUT IS D, THE RETRACT R IS NOT USED)')
    expect(a).toContain('(HAAS G72: DEPTH OF CUT IS D, THE RETRACT R IS NOT USED)')
  })
  test('the path, the cuts and the feeds keep their digits', () => {
    const [orig] = latheNoComp
    for (const letters of ['XZ', 'F']) expect(words(a, letters)).toEqual(words(orig, letters))
    expect(a).toContain('N100 G00 X46.')
    expect(a).toContain('G70 P100 Q199')
  })
  test('a nose radius compensation written before G70 is refused', () => {
    expect(refused(() => translateProgram(latheCode[0], 'LATHE', { lathe: 'HAAS' }))).toContain('nose radius compensation')
  })
  test('G76 becomes one block with K, D and A', () => {
    const p = ['O1', 'G76 P011060 Q50 R0.05', 'G76 X21.5 Z-20. P1535 Q300 F2.', 'M30'].join('\n')
    expect(translateProgram(p, 'LATHE', { lathe: 'HAAS' }).split('\n')).toEqual([
      'O1', '(HAAS G76: FINISH ALLOWANCE IS SETTING 86, LAST CUT IS SETTING 99, CHAMFER IS M23 AND SETTINGS 95 / 96)', 'G76 X21.5 Z-20. K1.535 D0.3 A60 F2.', 'M30'])
    expect(translateProgram(['G76 P010000 Q50 R0.05', 'G76 X21.5 Z-20. P800 Q250 F1.5'].join('\n'), 'LATHE', { lathe: 'HAAS' }).split('\n')[1]).toBe('G76 X21.5 Z-20. K0.8 D0.25 F1.5')
  })
  test('a lone G71 line is refused', () => {
    expect(refused(() => translateProgram('G71 U1. R0.5\nM30', 'LATHE', { lathe: 'HAAS' }))).toContain('Haas G71')
  })
  test('the shop style still works on the Haas text, and the second pass changes nothing', () => {
    const once = restyleProgram(a, SHOP_STYLE, { drawingNo: 'PI-1729', index: 0, kind: 'LATHE' })
    expect(restyleProgram(once, SHOP_STYLE, { drawingNo: 'PI-1729', index: 0, kind: 'LATHE' })).toBe(once)
    expect(translateProgram(a, 'LATHE', { lathe: 'HAAS' })).toBe(a)
  })
})

describe('Mitsubishi', () => {
  test('lathe text is the Fanuc text (same G70 G71 G72 G76 G30 words in the 700/70 manual)', () => {
    for (const c of latheCode) expect(translateProgram(c, 'LATHE', { lathe: 'MITSUBISHI' })).toBe(c)
  })
  test('milling without taps is the Fanuc text', () => {
    for (const c of noTap) expect(translateProgram(c, 'FANUC_MILL', T('MITSUBISHI'))).toBe(c)
  })
  test('tapping, fine boring and a dwell are refused, not guessed', () => {
    expect(refused(() => translateProgram(withTap[0], 'FANUC_MILL', T('MITSUBISHI')))).toContain('tapping is not written')
    expect(refused(() => translateProgram('M29 S100', 'FANUC_MILL', T('MITSUBISHI')))).toContain('tapping')
    expect(refused(() => translateProgram('G98 G76 X1. Y2. Z-5. R2. Q0.5 P0 F100', 'FANUC_MILL', T('MITSUBISHI')))).toContain('fine boring')
    expect(refused(() => translateProgram('G98 G82 X1. Y2. Z-5. R2. P500 F100', 'FANUC_MILL', T('MITSUBISHI')))).toContain('dwell')
    expect(refused(() => translateProgram('G98 G82 X1. Y2. Z-5. R2. P0 F100', 'FANUC_MILL', T('MITSUBISHI')))).toBeNull()
  })
})

describe('Heidenhain ISO', () => {
  const out = noTap.map(c => translateProgram(c, 'FANUC_MILL', T('HEIDENHAIN_ISO')))
  const lines = out[0].split('\n')
  test('program wrapper, tool call and the first cycle are written as the manuals show them', () => {
    expect(lines[0]).toBe('%O2000 G71 *')
    expect(lines.at(-1)).toBe('N99999999 %O2000 G71 *')
    expect(lines.slice(0, 22)).toEqual([
      '%O2000 G71 *', ';PI-1729 - SIDE A MILLING AND DRILLING',
      ';HEIDENHAIN ISO: DATUM FROM THE ACTIVE PRESET, TOOL LENGTH FROM THE TOOL TABLE (TOOL NUMBER = H OFFSET NUMBER)',
      ';X0 Y0 = PART AXIS, Z0 = OUTER FACE OF SIDE A', 'N10 G90 G40*', ';T1 = SPOT DRILL 90 DEG', 'N20 T1 G17 S1910*', 'N30 G00 G90 G40 X+28.284 Y+28.284*',
      'N40 G00 G90 Z+50 M3 M8*', 'N50 G200 DRILLING', 'Q200=0 ;SET-UP CLEARANCE', 'Q201=-5.45 ;DEPTH', 'Q206=382 ;FEED RATE FOR PLNGNG', 'Q202=5.45 ;PLUNGING DEPTH',
      'Q210=0 ;DWELL TIME AT TOP', 'Q203=-23 ;SURFACE COORDINATE', 'Q204=73 ;2ND SET-UP CLEARANCE', 'Q211=0 ;DWELL TIME AT DEPTH', 'Q395=0 ;DEPTH REFERENCE',
      'N60 G00 G90 G40 X+28.284 Y+28.284 M99*', 'N70 G200 DRILLING', 'Q200=0 ;SET-UP CLEARANCE',
    ])
  })
  test('the cycle depth is the exact difference of Z and R, the hole positions are the Fanuc ones', () => {
    for (let i = 0; i < out.length; i++) {
      const fanuc = noTap[i].split('\n').filter(l => /G8[1235]/.test(l)).map(l => [/X(\S+)/.exec(l)![1], /Y(\S+)/.exec(l)![1]].map(Number))
      const heid = out[i].split('\n').filter(l => l.endsWith('M99*')).map(l => [/X(\S+)/.exec(l)![1], /Y(\S+)/.exec(l)![1]].map(Number))
      expect(heid).toEqual(fanuc)
      const depths = [...out[i].matchAll(/^Q201=(\S+)/gm)].map(m => Number(m[1]))
      const z = noTap[i].split('\n').filter(l => /G8[1235]/.test(l)).map(l => Number(/Z(\S+)/.exec(l)![1]) - Number(/R(\S+)/.exec(l)![1]))
      for (const d of depths) expect(z.some(x => Math.abs(x - d) < 1e-9)).toBe(true)
    }
  })
  test('no Fanuc-only word is left (G54 and G80 / G28 mean other things on a TNC)', () => {
    for (const o of out) {
      expect(o).not.toMatch(/\bG(54|43|49|80|28|98|99|21|94)\b/)
      expect(o).not.toContain('M06')
      for (const l of o.split('\n')) expect(/^(%|N\d+ |Q\d+=|;)/.test(l)).toBe(true)
    }
  })
  test('blocks are numbered in tens and end with *', () => {
    const blocks = lines.filter(l => /^N\d+ /.test(l) && !/^N99999999/.test(l) && !/DRILLING|REAMING/.test(l))
    expect(blocks.every(l => l.endsWith('*'))).toBe(true)
    const ns = lines.filter(l => /^N\d+ /.test(l) && !/^N99999999/.test(l)).map(l => Number(/^N(\d+)/.exec(l)![1]))
    expect(ns).toEqual(ns.map((_, i) => (i + 1) * 10))
  })
  test('tapping, arcs, radius compensation and fine boring are refused with a plain message', () => {
    expect(refused(() => translateProgram(withTap[0], 'FANUC_MILL', T('HEIDENHAIN_ISO')))).toContain('tapping')
    const head = ['%', 'O2000 (T)', 'G21 G17 G40 G49 G80 G90 G94', 'T1 M06', 'G54 G00 X0. Y0.', 'S1000 M03', 'G43 Z50. H1 M08']
    for (const bad of ['G03 X1. Y2. I1. J0. F100', 'G41 G01 X1. Y2. D1 F100', 'G98 G76 X1. Y2. Z-5. R2. Q0.5 P0 F100', 'G98 G73 X1. Y2. Z-5. R2. Q1. F100']) {
      expect(refused(() => translateProgram([...head, bad, 'M30', '%'].join('\n'), 'FANUC_MILL', T('HEIDENHAIN_ISO')))).toContain('Only drilling programs')
    }
    expect(refused(() => translateProgram([...head.slice(0, 6), 'G43 Z50. H9 M08', 'M30', '%'].join('\n'), 'FANUC_MILL', T('HEIDENHAIN_ISO')))).toContain('tool number')
  })
  test('G82 dwell is in seconds, G85 is the reaming cycle with the same feed out, G83 gives the peck as plunging depth', () => {
    const head = ['%', 'O2000 (T)', 'G21 G17 G40 G49 G80 G90 G94', 'T1 M06', 'G54 G00 X0. Y0.', 'S1000 M03', 'G43 Z50. H1 M08']
    const o = translateProgram([...head, 'G98 G82 X1. Y2. Z-6. R2. P500 F100', 'G98 G85 X1. Y2. Z-6. R2. F100', 'G98 G83 X1. Y2. Z-12. R2. Q3. F100', 'G80', 'M30', '%'].join('\n'), 'FANUC_MILL', T('HEIDENHAIN_ISO'))
    expect(o).toContain('Q201=-8 ;DEPTH')
    expect(o).toContain('Q211=0.5 ;DWELL TIME AT DEPTH')
    expect(o).toContain('G201 REAMING')
    expect(o).toContain('Q208=100 ;RETRACTION FEED RATE')
    expect(o).toContain('Q202=3 ;PLUNGING DEPTH')
    expect(o).toContain('Q201=-14 ;DEPTH')
    expect(o).toContain('Q204=48 ;2ND SET-UP CLEARANCE')
  })
  test('a cycle that is already defined is not defined again', () => {
    expect((out[0].match(/G200 DRILLING/g) ?? []).length).toBeLessThan((out[0].match(/M99\*/g) ?? []).length)
  })
  test('the file type is .I', () => {
    expect(programExtension('HEIDENHAIN_ISO')).toBe('i')
    expect(programExtension('SIEMENS')).toBe('mpf')
    expect(programExtension('HAAS')).toBe('nc')
  })
})

describe('the hook and the settings', () => {
  test('Fanuc and Siemens change nothing and give the same list back', () => {
    const list = noTap.map(code => ({ code }))
    expect(styledPrograms(list, undefined, { dialect: 'FANUC', lathe: 'FANUC' })).toBe(list)
    expect(styledPrograms(list, undefined, { dialect: 'SIEMENS' })).toBe(list)
  })
  test('a Haas program with the shop style is translated first and restyled after', () => {
    const [p] = styledPrograms(withTap.map(code => ({ code })), 'SHOP', { drawingNo: 'PI-1729', dialect: 'HAAS' })
    expect(p.code).not.toContain('M29')
  })
  test('Heidenhain keeps its own layout even with the shop style', () => {
    const [p] = styledPrograms(noTap.map(code => ({ code })), 'SHOP', { drawingNo: 'PI-1729', dialect: 'HEIDENHAIN_ISO' })
    expect(p.code.split('\n')[0]).toBe('%O2000 G71 *')
  })
  test('the schema takes the new controls and nothing else', () => {
    const base = defaultGenerateInput()
    for (const d of ['FANUC', 'SIEMENS', 'HAAS', 'MITSUBISHI', 'HEIDENHAIN_ISO']) expect(generateSchema.safeParse({ ...base, mill: { ...base.mill, dialect: d } }).success).toBe(true)
    expect(generateSchema.safeParse({ ...base, mill: { ...base.mill, dialect: 'MAZAK' } }).success).toBe(false)
    expect(generateSchema.safeParse({ ...base, lathe: { ...base.lathe, controller: 'HAAS' } }).success).toBe(true)
    expect(generateSchema.safeParse({ ...base, lathe: { ...base.lathe, controller: 'HEIDENHAIN_ISO' } }).success).toBe(false)
  })
})
