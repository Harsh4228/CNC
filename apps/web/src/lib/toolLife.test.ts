import { describe, expect, test } from 'bun:test'
import { toolLifeState } from './toolLife'

describe('toolLifeState', () => {
  test('no life saved gives nothing', () => { expect(toolLifeState(null, 5)).toBeNull(); expect(toolLifeState(0, 0)).toBeNull() })
  test('levels', () => {
    expect(toolLifeState(100, '10.00')?.level).toBe('ok')
    expect(toolLifeState(100, 85)?.level).toBe('near')
    expect(toolLifeState(100, 100)?.level).toBe('over')
    expect(toolLifeState(100, 120)?.left).toBe(0)
  })
})
