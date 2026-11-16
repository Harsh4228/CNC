// CAM placeholders in AI-written NC programs: every "Needs CAM" feature of the approved setup plan must end up
// as a marked block the programmer fills with code from their CAM system before simulation and prove-out.
import { describe, expect, test } from 'bun:test'
import { buildNcPlaceholder, ensureNcPlaceholders, type SetupPlan } from '../src/services/ai.service'

const plan = (features: Array<{ id: string; status: 'AI_GENERATED' | 'NEEDS_CAM'; placeholderFilled?: boolean }>): SetupPlan => ({
  assumptions: [],
  programmingNotes: null,
  operations: [{
    opNo: '10', machineType: 'VMC', clampingMethod: 'Vice', jawSizeMm: 125, workOffset: 'G54',
    workZeroDescription: 'Top face, left-front corner', stockDimensions: '100 x 80 x 40', notes: null,
    features: features.map(f => ({
      id: f.id, type: 'pocket', description: `Feature ${f.id}`, status: f.status,
      toolRecommendation: 'D10 end mill', cuttingStrategy: null, placeholderFilled: f.placeholderFilled ?? false,
    })),
  }],
})

const program = ['%', 'O1000 (TEST)', 'G21 G90 G17', 'T1 M6', 'G0 X0 Y0', 'M30', '%'].join('\n')

describe('ensureNcPlaceholders', () => {
  test('adds a missing NEEDS_CAM block before M30, leaves programmed features alone', () => {
    const out = ensureNcPlaceholders(program, plan([{ id: 'f1', status: 'AI_GENERATED' }, { id: 'f2', status: 'NEEDS_CAM' }]))
    const lines = out.split('\n')
    const start = lines.findIndex(l => l.includes('NEEDS_CAM_PLACEHOLDER id=f2 '))
    expect(start).toBeGreaterThan(0)
    expect(lines.findIndex(l => l.trim() === 'M30')).toBeGreaterThan(start)
    expect(out).toContain('END_PLACEHOLDER id=f2 ')
    expect(out).not.toContain('id=f1 ')
  })

  test('keeps a block the AI already wrote (no duplicate)', () => {
    const withBlock = program.replace('M30', `${buildNcPlaceholder('f2', 'Feature f2', null, null)}\nM30`)
    const out = ensureNcPlaceholders(withBlock, plan([{ id: 'f2', status: 'NEEDS_CAM' }]))
    expect(out.match(/NEEDS_CAM_PLACEHOLDER id=f2 /g)?.length).toBe(1)
  })

  test('a feature already filled with CAM code gets no new block', () => {
    const out = ensureNcPlaceholders(program, plan([{ id: 'f2', status: 'NEEDS_CAM', placeholderFilled: true }]))
    expect(out).toBe(program)
  })

  test('M2 / M02 / N-numbered end is found; M20-something is not an end', () => {
    const p = ['O1', 'N10 G0 X0', 'M200', 'N90 M02', '%'].join('\n')
    const out = ensureNcPlaceholders(p, plan([{ id: 'f9', status: 'NEEDS_CAM' }])).split('\n')
    const block = out.findIndex(l => l.includes('id=f9 '))
    expect(block).toBe(3)
    expect(out[out.length - 2]).toBe('N90 M02')
  })

  test('a program without an end gets the blocks appended', () => {
    const out = ensureNcPlaceholders('G0 X0\nG1 X10 F100', plan([{ id: 'f3', status: 'NEEDS_CAM' }]))
    expect(out.trimEnd().endsWith('END_PLACEHOLDER id=f3 =====')).toBe(true)
  })

  test('the block is what fill-placeholder replaces (same start / end markers)', () => {
    const block = buildNcPlaceholder('f7', 'Pocket', 'D8', 'adaptive')
    const re = /; ===== NEEDS_CAM_PLACEHOLDER id=f7 =====\r?\n[\s\S]*?; ===== END_PLACEHOLDER id=f7 =====/
    expect(re.test(block)).toBe(true)
  })
})
