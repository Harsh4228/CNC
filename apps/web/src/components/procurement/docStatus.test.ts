import { describe, expect, test } from 'bun:test'
import { pendingQty, poPrimaryAction, statusLabel } from './docStatus'

describe('docStatus', () => {
  test('primary action by status', () => {
    expect(poPrimaryAction('DRAFT')).toBe('send')
    expect(poPrimaryAction('SENT')).toBe('receive')
    expect(poPrimaryAction('PARTIAL')).toBe('receive')
    expect(poPrimaryAction('RECEIVED')).toBe('close')
    expect(poPrimaryAction('CLOSED')).toBeNull()
    expect(poPrimaryAction(undefined)).toBeNull()
  })
  test('status labels', () => {
    expect(statusLabel('')).toBe('All')
    expect(statusLabel('PARTIAL')).toBe('Partial')
    expect(statusLabel('IN_PROGRESS')).toBe('In progress')
  })
  test('pending never negative', () => {
    expect(pendingQty(10, 4)).toBe(6)
    expect(pendingQty(10, 12)).toBe(0)
    expect(pendingQty(10, 4, 3)).toBe(3)
  })
})
