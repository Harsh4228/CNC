// Work-order release gate: every machining step needs a program or a released work instruction (engineering/controlDocuments)
import { describe, expect, it } from 'bun:test'
import { stepsWithoutControlDoc, controlDocMessage } from '@/modules/engineering/controlDocuments'
import { wiNumber } from '@/modules/engineering/workInstructions'

describe('stepsWithoutControlDoc', () => {
  const programs = new Map([['s20', { versionId: 'v1' }]])
  const instructions = new Map([['s50', 'wv1']])

  it('lists only machining steps with neither document', () => {
    const steps = [
      { id: 's10', sequence: 10, kind: 'MANUAL' },   // saw cut on a bench: no document needed
      { id: 's20', sequence: 20, kind: 'MACHINE' },  // CNC lathe with its program
      { id: 's30', sequence: 30, kind: 'MACHINE' },  // VMC, nothing yet
      { id: 's40', sequence: 40, kind: 'OUTSIDE' },  // heat treatment at a vendor
      { id: 's50', sequence: 50, kind: 'MACHINE' },  // radial drill with a released work instruction
    ]
    expect(stepsWithoutControlDoc(steps, programs, instructions)).toEqual([30])
  })

  it('ignores ad-hoc job cards that are not routing steps', () => {
    expect(stepsWithoutControlDoc([{ id: null, sequence: 10, kind: 'MACHINE' }], programs, instructions)).toEqual([])
  })

  it('names every missing op in the message', () => {
    expect(controlDocMessage('WO-0007', [30, 60])).toContain('Op 30, Op 60 have no released NC program or work instruction')
    expect(controlDocMessage('WO-0007', [30])).toContain('Op 30 has no')
  })
})

describe('wiNumber', () => {
  it('is WI-<item>-<op>', () => expect(wiNumber('P1234', 50)).toBe('WI-P1234-50'))
})
