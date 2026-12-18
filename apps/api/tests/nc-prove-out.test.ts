import { describe, expect, test } from 'bun:test'
import { proofState, stepRows, measuredGap } from '../src/modules/engineering/ncProveOut.logic'
import { addProveOutSchema } from '../src/modules/engineering/ncProveOut.validation'
import { compareProgramText, readBlock, noteWords } from '../src/modules/cam/programCompare'

const e = (step: string, result: string, at: number) => ({ id: `${step}${at}`, step, result, note: null, measurements: null, doneByName: null, doneAt: new Date(at), createdAt: new Date(at) })

describe('prove-out state', () => {
  test('starts as not yet, then dry run, then first part', () => {
    expect(proofState([]).label).toBe('Not yet')
    expect(proofState([e('READ_THROUGH', 'PASS', 1)]).code).toBe('NOT_YET')
    expect(proofState([e('DRY_RUN', 'PASS', 1)]).label).toBe('Dry run done')
    expect(proofState([e('DRY_RUN', 'PASS', 1), e('FIRST_PART', 'PASS', 2)]).label).toBe('First part passed')
  })
  test('a newer fail wins, a newer pass fixes it, a note changes nothing', () => {
    expect(proofState([e('DRY_RUN', 'PASS', 1), e('DRY_RUN', 'FAIL', 2)]).code).toBe('FAILED')
    expect(proofState([e('DRY_RUN', 'FAIL', 1), e('DRY_RUN', 'PASS', 2)]).code).toBe('DRY_RUN_DONE')
    expect(proofState([e('DRY_RUN', 'FAIL', 1), e('DRY_RUN', 'NOTE', 2)]).code).toBe('FAILED')
  })
  test('rows list every step', () => {
    expect(stepRows([e('DRY_RUN', 'PASS', 1)]).map(r => !!r.latest)).toEqual([false, true, false, false, false])
    expect(measuredGap({ feature: 'a', nominal: '10,0', measured: '10.02' })).toBe(0.02)
    expect(measuredGap({ feature: 'a', nominal: 'x', measured: '1' })).toBeNull()
  })
  test('validation: fail needs a note, measurements only on the first part', () => {
    expect(addProveOutSchema.safeParse({ step: 'DRY_RUN', result: 'FAIL' }).success).toBe(false)
    expect(addProveOutSchema.safeParse({ step: 'DRY_RUN', result: 'PASS' }).success).toBe(true)
    expect(addProveOutSchema.safeParse({ step: 'DRY_RUN', result: 'PASS', measurements: [{ feature: 'a', nominal: '1', measured: '1' }] }).success).toBe(false)
    expect(addProveOutSchema.safeParse({ step: 'FIRST_PART', result: 'PASS', measurements: [{ feature: 'a', nominal: '1', measured: '1' }] }).success).toBe(true)
  })
})

describe('program compare', () => {
  test('ignores line numbers, comments, spacing and number form', () => {
    expect(readBlock('N10 G01 X10. Y-5.50 F200 (cut)')).toEqual(['G1', 'X10', 'Y-5.5', 'F200'])
    const r = compareProgramText('O1\nN10 G0 X10.\nG1 Z-5. F100\n', '%\n(shop)\nG00 X10.0\nN20 G01 Z-5 F100.0 ; x\n')
    expect(r.rows.every(x => x.type === 'same')).toBe(true)
  })
  test('names the kind of each differing word', () => {
    const n = noteWords(['T1'], ['T5']).concat(noteWords(['S1000', 'F100', 'Z-5'], ['S1200', 'F150', 'Z-4']))
    expect(n.map(x => x.kind)).toEqual(['tool', 'speed', 'feed', 'depth'])
    expect(noteWords(['G83', 'Z-20', 'Q3'], ['G81', 'Z-20']).map(x => x.kind)).toEqual(['cycle', 'cycle'])
    expect(noteWords(['G55'], ['G54'])[0].kind).toBe('offset')
  })
  test('summary: tool order, cycles, cut moves, time, moved blocks', () => {
    const ours = 'T1 M6\nG54\nG81 X1 Y1 Z-5 R2 F100\nT2 M6\nG1 X10 F200\nG1 X20\n'
    const theirs = 'T2 M6\nG1 X10 F200\nG1 X20\nT1 M6\nG54\nG83 X1 Y1 Z-5 R2 Q2 F100\n'
    const r = compareProgramText(ours, theirs)
    const s = r.summary
    expect(s.toolOrder.same).toBe(false)
    expect(s.toolOrder.sameTools).toBe(true)
    expect(s.cycles.ours.G81).toBe(1)
    expect(s.cycles.theirs.G83).toBe(1)
    expect(s.cutMoves).toEqual({ ours: 2, theirs: 2 })
    expect(s.time.ours.minutes).not.toBeNull()
    expect(s.lines.length).toBeGreaterThan(4)
    expect(r.rows.some(x => x.type !== 'same')).toBe(true)
  })
  test('a very long unlike pair is refused, not frozen', () => {
    const a = Array.from({ length: 5000 }, (_, i) => `G1 X${i}`).join('\n')
    const b = Array.from({ length: 5000 }, (_, i) => `G1 Y${i}`).join('\n')
    expect(() => compareProgramText(a, b)).toThrow()
  })
})
