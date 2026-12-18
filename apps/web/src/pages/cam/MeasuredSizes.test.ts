import { describe, expect, test } from 'bun:test'
import { CAM_FIXTURE_KINDS, CAM_FIXTURE_SIZE_KEYS } from '@/lib/api'
import { MEASURE_GUIDE } from './measureGuide'

describe('measured sizes guide', () => {
  test('every field is a real fixture column and says what the simulator does', () => {
    for (const g of MEASURE_GUIDE) {
      expect(CAM_FIXTURE_KINDS.some(k => k[0] === g.kind)).toBe(true)
      for (const f of g.fields) {
        expect(f.key === 'maxRpm' || (CAM_FIXTURE_SIZE_KEYS as readonly string[]).includes(f.key)).toBe(true)
        expect(f.where.length).toBeGreaterThan(10)
        expect(f.sim.length).toBeGreaterThan(10)
      }
    }
  })
})
