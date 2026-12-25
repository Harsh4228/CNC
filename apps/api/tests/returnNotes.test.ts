import { describe, expect, test } from 'bun:test'
import { returnRoomProblem } from '../src/modules/finance/returnNotes'

describe('notes made from a return challan', () => {
  test('never more pieces than the challan sent back; drafts already count', () => {
    expect(returnRoomProblem('RC-26-00001', 20, 0, 20, 'debit')).toBeNull()
    expect(returnRoomProblem('RC-26-00001', 20, 15, 5, 'credit')).toBeNull()
    expect(returnRoomProblem('RC-26-00001', 20, 15, 6, 'debit')).toBe('RC-26-00001: only 5 of the 20 returned are left to debit')
    expect(returnRoomProblem('RC-26-00001', 20, 20, 1, 'credit')).toBe('RC-26-00001 is fully credited already')
    expect(returnRoomProblem('RC-26-00002', 0.45, 0.2, 0.25, 'debit')).toBeNull() // kg: decimals are fine
  })
})
