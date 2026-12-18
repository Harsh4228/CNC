import { describe, expect, test } from 'bun:test'
import { findFeatures } from '@/modules/cam/features'
import { readStepSolid } from '@/modules/cam/step'
import { lathePrograms, type LatheSettings } from '@/modules/cam/lathe'
import { drillPrograms, type MillSettings } from '@/modules/cam/mill'
import { DEFAULT_STYLE, SHOP_STYLE, STYLES, formatNumber, restyle, restyleProgram, styledPrograms, tokenize, join, detectKind } from '@/modules/cam/post'
import { flange } from './helpers/stepWriter'

const lathe: LatheSettings = {
  stockDia: null, stockPerSide: 2, preHoleDia: null, depthOfCut: 1, retract: 0.5, finishX: 0.5, finishZ: 0.15,
  roughFeed: 0.25, finishFeed: 0.12, cuttingSpeed: 150, maxRpm: 800, maxSpeedCode: 'G92', home: 'G30', noseComp: true, programNo: 1000,
  tools: { roughOd: 'T0101', finishOd: 'T0505', roughBore: 'T0303', finishBore: 'T0707', grooveOd: 'T0909', grooveBore: 'T1010', threadOd: 'T1111', threadBore: 'T1212' },
  groove: { cut: true, width: 3, feed: 0.06, peck: 2, reach: 10 }, threads: [], threadSpeed: 80,
}
const mill = (dialect: 'FANUC' | 'SIEMENS'): MillSettings => ({
  dialect, programNo: 2000, spot: true, drillSpeed: 60, tapSpeed: 8, safeZ: 50, taps: [{ holeDia: 6.5, name: 'M8', pitch: 1.25, drillDia: 6.8 }],
  endMills: [16, 12, 10, 8, 6, 4], stepDown: 2, stepOver: 0.5, millSpeed: 80, feedPerTooth: 0.04, flutes: 4, allowance: 0.3, maxDrill: 25, face: { on: true, dia: 63, stock: 1 }, rotary: { offset: 0, reverse: false },
})
const none = { outer: new Map<number, number>(), inner: new Map<number, number>() }
const part = findFeatures(readStepSolid(flange()))
const latheCode = lathePrograms(part, lathe, none, 'PI-1729').map(p => p.code)
const fanucCode = drillPrograms(part.holes, mill('FANUC'), 'PI-1729', part.pockets, undefined, 50).map(p => p.code)
const siemensCode = drillPrograms(part.holes, mill('SIEMENS'), 'PI-1729', part.pockets, undefined, 50).map(p => p.code)

/** Every word of a program as letter + value, without comments: what the machine would move to */
const motion = (code: string) => code.split(/\r?\n/).flatMap(l => tokenize(l).filter(t => t.t === 'word')
  .map(t => (t.t === 'word' ? `${t.letter.toUpperCase()}${Number(t.num)}` : ''))).filter(w => !/^[NOM]/.test(w)).sort()

describe('post-processor: numbers', () => {
  const dotZero = { integer: 'dotZero', zero: 'dotZero', leadingZero: 'keep' } as const
  const dot = { integer: 'dot', zero: 'dotZero', leadingZero: 'never' } as const
  test('whole numbers and zero', () => {
    expect(['10.', '10', '10.0', '0.', '-3.', '0.0'].map(n => formatNumber(n, dotZero))).toEqual(['10.0', '10.0', '10.0', '0.0', '-3.0', '0.0'])
    expect(['10.', '10', '10.0', '0.', '-3.0', '0.0', '0'].map(n => formatNumber(n, dot))).toEqual(['10.', '10.', '10.', '0.0', '-3.', '0.0', '0.0'])
  })
  test('fractions keep every digit, only the leading zero changes', () => {
    expect(formatNumber('0.588', dot)).toBe('.588')
    expect(formatNumber('-0.05', dot)).toBe('-.05')
    expect(formatNumber('.5', { ...dot, leadingZero: 'always' })).toBe('0.5')
    expect(formatNumber('12.340', dot)).toBe('12.340')
  })
  test('nothing else is read as a number', () => {
    expect(formatNumber('abc', dot)).toBe('abc')
    expect(formatNumber('.', dot)).toBe('.')
  })
})

describe('post-processor: tokenizer', () => {
  test('joining the tokens gives the line back', () => {
    for (const l of ['G21G40G99', 'N10 G01  X-.5 Y0.0 ; text', 'CYCLE84(3,0,3,-22,,1,"UNC",1)', 'G03 X1. Y2. CR=.588 F800.', '(A (B) C) G1', '', '   ', 'MCALL', 'Z1.T3 M8 ']) {
      expect(join(tokenize(l), 'keep')).toBe(l)
    }
  })
  test('cycle calls, names and comments are not touched by any style', () => {
    const lines = ['CYCLE84(3,0,3,-22,,1,3,,16,0,150,150)', 'MCALL', ';G1 X10 not a move', '(G1 X10 not a move)', 'G03 X1. Y2. CR=.588']
    const out = restyle(lines.join('\n'), { ...SHOP_STYLE.siemensMill, numbering: 'keep', fileHeader: false, millInitLines: [] }, { kind: 'SIEMENS_MILL' })
    expect(out.split('\n').slice(0, 4)).toEqual(lines.slice(0, 4))
    expect(out.split('\n')[4]).toBe('G03 X1. Y2. CR=.588')
  })
})

describe('post-processor: default style', () => {
  test('changes nothing, byte for byte', () => {
    for (const code of [...latheCode, ...fanucCode, ...siemensCode, 'G1  X5 \r\n']) expect(restyleProgram(code, DEFAULT_STYLE)).toBe(code)
    const list = [{ code: 'G1 X1.' }]
    expect(styledPrograms(list, undefined)).toBe(list)
    expect(styledPrograms(list, 'DEFAULT')).toBe(list)
  })
  test('a style with every option off is the identity too', () => {
    for (const code of [...latheCode, ...fanucCode, ...siemensCode]) expect(restyleProgram(code, { ...DEFAULT_STYLE, name: 'SHOP' })).toBe(code)
  })
})

describe('post-processor: shop style', () => {
  const [a, b] = styledPrograms(latheCode.map(code => ({ code })), 'SHOP', { drawingNo: 'PI-1729' }).map(p => p.code)

  test('kinds are told apart', () => {
    expect(latheCode.map(c => detectKind(c.split('\n')))).toEqual(['LATHE', 'LATHE'])
    expect(fanucCode.map(c => detectKind(c.split('\n')))[0]).toBe('FANUC_MILL')
    expect(siemensCode.map(c => detectKind(c.split('\n')))[0]).toBe('SIEMENS_MILL')
  })

  test('a lathe tool block is written as the shop writes it', () => {
    const lines = a.split('\n')
    expect(lines[0]).toBe('%')
    expect(lines[1]).toBe('O1729(PI-1729 - END A)')
    expect(b.split('\n')[1]).toBe('O1730(PI-1729 - END B)')
    const at = lines.findIndex(l => l.startsWith('N1('))
    expect(lines.slice(at, at + 6)).toEqual(['N1(ROUGH FACE)', 'G21G40G99', 'G30U0.0W0.0', 'T0101', 'G92S800', 'G96S150M03'])
    expect(lines).toContain('G0X108.0Z10.0')
    expect(lines.some(l => /^G0Z3\.0M07$/.test(l))).toBe(true)
    expect(lines.at(-2)).toBe('M30')
    expect(lines.at(-3)).not.toBe('M01')
    expect(lines.at(-1)).toBe('%')
  })

  test('the blocks a G71 cycle jumps to are not renumbered', () => {
    expect(a).toContain('G71P100Q199U0.5W0.15F0.25')
    expect(a).toContain('N100G0X46.0')
    expect(a).toContain('N199G1X104.0')
    // tool titles take the numbers in turn, skipping the ones the cycles use
    const titles = a.split('\n').filter(l => /^N\d+\(/.test(l)).map(l => Number(/^N(\d+)/.exec(l)![1]))
    expect(titles).toEqual(titles.map((_, i) => i + 1).filter(n => ![10, 19, 100, 199, 200, 299].includes(n)).slice(0, titles.length))
  })

  test('a Siemens program gets the NX header, start-up words and block numbers', () => {
    const [p] = styledPrograms(siemensCode.map(code => ({ code })), 'SHOP', { drawingNo: 'PI-1729' })
    const lines = p.code.split('\n')
    expect(lines[0]).toBe(';%_N_PI-1729-1_MPF')
    expect(lines[1]).toBe(';$ PATH=/_N_MPF_DIR')
    expect(lines.filter(l => /^N\d+ /.test(l)).map(l => Number(/^N(\d+) /.exec(l)![1]))).toEqual(Array.from({ length: lines.filter(l => /^N\d+ /.test(l)).length }, (_, i) => i + 1))
    expect(p.code).toContain('N2 T01 M06')
    expect(p.code).toContain('G00 Z50. M09')
    expect(p.code).toContain('M08')
    // a drilling-only program is not given the contour-milling words
    expect(p.code).not.toContain('SOFT')
    expect(p.code).toContain('CYCLE81(')
  })

  test('a program that mills gets the start-up words after its safety line, once', () => {
    const src = '; PART\nG71 G17 G40 G90 G94\nT1 M6\nS3000 M3\nG54 G0 X0. Y0.\nG1 X10.5 Y0 F600\nG03 X0.5 Y-1.25 I-5. J0. F300\nM5\nM30'
    const out = restyleProgram(src, SHOP_STYLE, { kind: 'SIEMENS_MILL', fileName: 'A' })
    expect(out.split('\n')).toEqual([
      ';%_N_A_MPF', ';$ PATH=/_N_MPF_DIR', '; PART', 'N1 G71 G17 G40 G90 G94', 'N2 G642', 'N3 SOFT', 'N4 COMPCAD', 'N5 FFWON', 'N6 T01 M06', 'N7 S3000 M03',
      'N8 G54 G00 X0.0 Y0.0', 'N9 G01 X10.5 Y0.0 F600.', 'N10 G03 X.5 Y-1.25 I-5. J0.0 F300.', 'N11 M05', 'N12 M30',
    ])
    expect(restyleProgram(out, SHOP_STYLE, { kind: 'SIEMENS_MILL', fileName: 'A' })).toBe(out)
  })

  test('Fanuc milling is left alone', () => {
    expect(styledPrograms(fanucCode.map(code => ({ code })), 'SHOP').map(p => p.code)).toEqual(fanucCode)
  })

  test('restyling twice is the same as once', () => {
    for (const code of [...latheCode, ...fanucCode, ...siemensCode]) {
      const once = restyleProgram(code, SHOP_STYLE, { drawingNo: 'PI-1729', index: 0, fileName: 'X' })
      expect(restyleProgram(once, SHOP_STYLE, { drawingNo: 'PI-1729', index: 0, fileName: 'X' })).toBe(once)
    }
  })

  test('no coordinate, feed or tool word changes', () => {
    for (const code of [...latheCode, ...fanucCode, ...siemensCode]) {
      const out = restyleProgram(code, SHOP_STYLE, { drawingNo: 'PI-1729', fileName: 'X' })
      // Siemens milling words and the O number are added or changed on purpose; everything else must be the same
      const keep = (w: string) => !/^(G642|O)/.test(w)
      expect(motion(out).filter(keep)).toEqual(motion(code).filter(keep).map(w => w))
    }
  })

  test('keeps CRLF line ends', () => {
    const out = restyleProgram('%\r\nO1 (X)\r\nG21 G40 G99\r\nM30\r\n%', SHOP_STYLE, { kind: 'LATHE' })
    expect(out).toBe('%\r\nO1(X)\r\nG21G40G99\r\nM30\r\n%')
  })

  test('G / M words: short and padded', () => {
    const s = (g: 'short' | 'padded', m: 'short' | 'padded') => restyle('G00 G1 G10.1 M3 M08 M30 T1', { ...DEFAULT_STYLE.lathe, gCodes: g, mCodes: m }, { kind: 'LATHE' })
    expect(s('short', 'short')).toBe('G0 G1 G10.1 M3 M8 M30 T1')
    expect(s('padded', 'padded')).toBe('G00 G01 G10.1 M03 M08 M30 T1')
  })

  test('spindle direction and coolant word', () => {
    const style = { ...DEFAULT_STYLE.lathe, spindleWord: 'M04', coolantWord: 'M08' } as const
    expect(restyle('G96 S150 M03\nG0 Z2. M07\nM3', style, { kind: 'LATHE' })).toBe('G96 S150 M04\nG0 Z2. M08\nM3')
  })

  test('the last M01 goes only when M30 follows it', () => {
    const style = { ...DEFAULT_STYLE.lathe, dropLastStop: true }
    expect(restyle('G0 Z1.\nM01\nM30', style, { kind: 'LATHE' })).toBe('G0 Z1.\nM30')
    expect(restyle('G0 Z1.\nM01\nG0 Z2.', style, { kind: 'LATHE' })).toBe('G0 Z1.\nM01\nG0 Z2.')
  })

  test('numbering: strip keeps cycle targets, every skips them', () => {
    const src = 'N5 G0 X1.\nG71 P10 Q20 U0.5\nN10 G1 X2.\nN20 G1 X3.\nG0 Z1.'
    expect(restyle(src, { ...DEFAULT_STYLE.lathe, numbering: 'strip' }, { kind: 'LATHE' })).toBe('G0 X1.\nG71 P10 Q20 U0.5\nN10 G1 X2.\nN20 G1 X3.\nG0 Z1.')
    expect(restyle(src, { ...DEFAULT_STYLE.lathe, numbering: 'every', numberStep: 5 }, { kind: 'LATHE' })).toBe('N5 G0 X1.\nN15 G71 P10 Q20 U0.5\nN10 G1 X2.\nN20 G1 X3.\nN25 G0 Z1.')
  })
})

describe('post-processor: property, random programs', () => {
  // A small deterministic generator, so a failure can be repeated
  let seed = 12345
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)]
  const value = () => pick([() => String(Math.floor(rnd() * 500)), () => (rnd() * 500).toFixed(pick([1, 2, 3])), () => `${Math.floor(rnd() * 90)}.`, () => `.${Math.floor(rnd() * 999)}`, () => `0.${Math.floor(rnd() * 999)}`, () => '0', () => '0.0', () => `${Math.floor(rnd() * 9)}.0`])()
  const word = () => {
    const l = pick(['X', 'Y', 'Z', 'U', 'W', 'I', 'J', 'A', 'B', 'C', 'F', 'R', 'Q', 'K', 'S', 'P', 'H', 'D', 'L', 'E'])
    return `${l}${pick(['', '-', '+'])}${value()}`
  }
  const line = () => {
    const kind = rnd()
    if (kind < 0.1) return `(${pick(['TOOL X10', 'g1 x1.', 'CHECK Z-5'])})`
    if (kind < 0.15) return `; note X5 ${word()}`
    if (kind < 0.25) return `CYCLE81(${value()},${value()},2,${value()})`
    if (kind < 0.3) return `G03 X${value()} Y${value()} CR=${value()}`
    const ws = () => pick(['', ' ', '  '])
    return [pick(['G0', 'G00', 'G1', 'G01', 'G2', 'G03', 'G83', 'G71', 'G76', 'M3', 'M03', 'M8', 'T1', 'T0101']), ...Array.from({ length: 1 + Math.floor(rnd() * 4) }, word)].join(ws() || ' ')
  }
  const programs = Array.from({ length: 150 }, () => Array.from({ length: 12 }, line).join('\n'))

  test('no number changes value and every style is idempotent', () => {
    for (const kind of ['LATHE', 'FANUC_MILL', 'SIEMENS_MILL'] as const) {
      for (const style of [SHOP_STYLE, { ...SHOP_STYLE, siemensMill: { ...SHOP_STYLE.siemensMill, numbering: 'strip' as const }, lathe: { ...SHOP_STYLE.lathe, spacing: 'spaced' as const, programNoFromDrawing: false } }]) {
        for (const code of programs) {
          const out = restyleProgram(code, style, { kind, drawingNo: 'PI-1729', fileName: 'T' })
          expect(motion(out)).toEqual(motion(code))
          expect(restyleProgram(out, style, { kind, drawingNo: 'PI-1729', fileName: 'T' })).toBe(out)
        }
      }
    }
  })

  test('comments and cycle calls come out as they went in', () => {
    for (const code of programs.slice(0, 60)) {
      const out = restyleProgram(code, SHOP_STYLE, { kind: 'SIEMENS_MILL', fileName: 'T' })
      for (const l of code.split('\n').filter(x => /^(\(|;|CYCLE81)/.test(x))) expect(out).toContain(l)
    }
  })
})

test('every style is registered', () => {
  expect(Object.keys(STYLES)).toEqual(['DEFAULT', 'SHOP', 'FANUC_STD'])
})
