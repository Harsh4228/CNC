// NC simulation sign-off: what a PASS must declare, and how the form sends it (multipart → JSON text).
import { describe, expect, test } from 'bun:test'
import { SIM_CHECKS, missingSimChecks } from '../src/modules/engineering/ncVerification'
import { recordSimulationSchema } from '../src/modules/engineering/engineering.validation'

const all = Object.fromEntries(SIM_CHECKS.map(c => [c.key, true]))

describe('simulation checklist', () => {
  test('every check confirmed → nothing missing', () => {
    expect(missingSimChecks(all)).toEqual([])
  })

  test('a check left out or false is missing', () => {
    const { noCollision: _n, ...rest } = all
    expect(missingSimChecks({ ...rest, noGouge: false }).map(c => c.key)).toEqual(['noCollision', 'noGouge'])
  })

  test('no checklist at all → every check missing', () => {
    expect(missingSimChecks(null)).toHaveLength(SIM_CHECKS.length)
  })
})

describe('recordSimulationSchema (multipart form)', () => {
  const machineId = '3f2c1d7e-8a4b-4c6d-9e0f-1a2b3c4d5e6f'

  test('checklist sent as JSON text is read; unknown keys are dropped', () => {
    const r = recordSimulationSchema.parse({ status: 'PASS', tool: 'VERICUT', machineId, checklist: JSON.stringify({ ...all, sneaky: true }) })
    expect(r.checklist).toEqual(all)
    expect(r.machineId).toBe(machineId)
  })

  test('empty machine field from the form means none', () => {
    const r = recordSimulationSchema.parse({ status: 'FAIL', tool: 'NX', machineId: '', checklist: '' })
    expect(r.machineId).toBeUndefined()
    expect(r.checklist).toBeUndefined()
  })

  test('a checklist value that is not true / false is refused', () => {
    expect(() => recordSimulationSchema.parse({ status: 'PASS', tool: 'NX', checklist: JSON.stringify({ noCollision: 'yes' }) })).toThrow()
  })

  test('an unknown simulation tool is refused', () => {
    expect(() => recordSimulationSchema.parse({ status: 'PASS', tool: 'GUESSWORK' })).toThrow()
  })
})
