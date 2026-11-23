import { describe, expect, it } from 'bun:test'
import { gstinCheckChar, gstinProblem, optGstin, stateCodeOfName } from '../src/utils/gstin'
import { splitGst } from '../src/modules/dispatch/gst'

describe('GSTIN', () => {
  it('accepts real GSTINs (check character matches)', () => {
    expect(gstinProblem('27AAPFU0939F1ZV')).toBeNull()
    expect(gstinProblem('24AAACC1206D1ZM')).toBeNull()
    expect(gstinCheckChar('27AAPFU0939F1Z')).toBe('V')
  })

  it('names what is wrong', () => {
    expect(gstinProblem('27AAPFU0939F1Z')).toContain('15 characters')
    expect(gstinProblem('2XAAPFU0939F1ZV')).toContain('state code then')
    expect(gstinProblem('40AAPFU0939F1ZV')).toContain('not a GST state code')
    expect(gstinProblem('27AAPFU0939F1ZW')).toContain('typo')
    // One character mistyped in the middle
    expect(gstinProblem('27AAPFU0938F1ZV')).toContain('typo')
  })

  it('field: blank is null, spaces and case are cleaned', () => {
    expect(optGstin.parse('')).toBeNull()
    expect(optGstin.parse(undefined)).toBeNull()
    expect(optGstin.parse(' 27aapfu 0939f1zv ')).toBe('27AAPFU0939F1ZV')
    expect(optGstin.safeParse('NOT-A-GST').success).toBe(false)
  })

  it('state names to codes', () => {
    expect(stateCodeOfName('Maharashtra')).toBe('27')
    expect(stateCodeOfName(' gujarat ')).toBe('24')
    expect(stateCodeOfName('Orissa')).toBe('21')
    expect(stateCodeOfName('Jammu & Kashmir')).toBe('01')
    expect(stateCodeOfName('Atlantis')).toBeNull()
    expect(stateCodeOfName(null)).toBeNull()
  })
})

describe('GST split with an unregistered buyer', () => {
  it('uses the customer state when the buyer has no GSTIN', () => {
    expect(splitGst(180, '24AAACC1206D1ZM', null, 'Maharashtra')).toEqual({ cgst: 0, sgst: 0, igst: 180 })
    expect(splitGst(180, '24AAACC1206D1ZM', null, 'Gujarat')).toEqual({ cgst: 90, sgst: 90, igst: 0 })
  })
  it('the GSTIN wins over the state on the master', () => {
    expect(splitGst(180, '24AAACC1206D1ZM', '24AAAAA0000A1Z5', 'Maharashtra').igst).toBe(0)
  })
  it('neither GSTIN nor known state: inside the seller state', () => {
    expect(splitGst(180, '24AAACC1206D1ZM', null, null).igst).toBe(0)
  })
})
