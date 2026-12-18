import { describe, expect, test } from 'bun:test'
import { planWoActions } from './woActions'

describe('planWoActions', () => {
  test('planned batch: release is the one primary button', () => {
    const p = planWoActions({ status: 'PLANNED', canEdit: true, fgAvailable: 0 })
    expect(p.primary).toBe('release')
    expect(p.more).toEqual(['reports', 'hold', 'cancel'])
  })
  test('on hold: resume first, no hold', () => {
    const p = planWoActions({ status: 'ON_HOLD', canEdit: true, fgAvailable: 0 })
    expect(p.primary).toBe('resume')
    expect(p.more).not.toContain('hold')
  })
  test('running with pieces ready: finished goods is primary', () => {
    expect(planWoActions({ status: 'IN_PROGRESS', canEdit: true, fgAvailable: 5 }).primary).toBe('finishedGoods')
  })
  test('read-only user only gets reports; cancelled gets nothing', () => {
    expect(planWoActions({ status: 'IN_PROGRESS', canEdit: false, fgAvailable: 5 })).toEqual({ primary: 'reports', more: [] })
    expect(planWoActions({ status: 'CANCELLED', canEdit: true, fgAvailable: 0 })).toEqual({ primary: null, more: [] })
  })
})
