// AI routing: each quality check gets the right gauge from the master; each planned insert tool its master insert
import { describe, expect, it } from 'bun:test'
import { pickGauge, threadKey, type GaugeRow, type DimForGauge } from '@/modules/engineering/planGauges'
import { isoInsertCodes } from '@/modules/engineering/planTools'

const g = (id: string, name: string, gaugeType: string | null, rangeMin: string | null = null, rangeMax: string | null = null): GaugeRow =>
  ({ id, code: id, name, gaugeType, rangeMin, rangeMax, calibrationStatus: 'VALID' })
const GAUGES = [
  g('vc', 'Digital vernier caliper 0-300 mm', 'VERNIER', '0', '300'),
  g('mc', 'Outside micrometer 150-175 mm', 'MICROMETER', '150', '175'),
  g('hg', 'Height gauge 0-300 mm', 'HEIGHT GAUGE', '0', '300'),
  g('tr', 'Thread ring 6-15/16-12 UN-2A (GO/NO-GO)', 'THREAD RING'),
  g('tp', 'Thread plug 4-7/8-12 UN-2B (GO/NO-GO)', 'THREAD PLUG'),
  g('tp38', 'Thread plug 3/8-16 UNC-2B (GO/NO-GO)', 'THREAD PLUG'),
]
const d = (over: Partial<DimForGauge>): DimForGauge => ({
  dimensionName: 'Ø100', dimensionType: 'DIAMETER', measuringInstrument: null, unit: 'mm',
  nominalValue: '100', upperLimit: null, lowerLimit: null, ...over,
})

describe('threadKey', () => {
  it('reads unified and metric designations the same way on both sides', () => {
    expect(threadKey('6-15/16 - 12 UN-2A')).toBe('6-15/16-12UN2A')
    expect(threadKey('Thread ring 6-15/16-12 UN-2A (GO/NO-GO)')).toBe('6-15/16-12UN2A')
    expect(threadKey('3/8-16 UNC-2B')).toBe('3/8-16UNC2B')
    expect(threadKey('M10 x 1.5 - 6H')).toBe('M10X1.5')
    expect(threadKey('Ø6.75')).toBeNull()
  })
})

describe('pickGauge', () => {
  it('a thread gets the gauge of the same designation', () => {
    expect(pickGauge(d({ dimensionName: '6-15/16 - 12 UN-2A', dimensionType: 'THREAD' }), GAUGES)).toBe('tr')
    expect(pickGauge(d({ dimensionName: '4-7/8-12 UN-2B', dimensionType: 'THREAD' }), GAUGES)).toBe('tp')
    expect(pickGauge(d({ dimensionName: '5/16-18 UNC-2B', dimensionType: 'THREAD' }), GAUGES)).toBeNull()
  })
  it('a micrometer only when its range covers the size (inch drawings converted)', () => {
    // Ø6.75 in = 171.45 mm → the 150-175 micrometer
    expect(pickGauge(d({ dimensionName: 'Ø6.75', unit: 'inch', nominalValue: '6.75', measuringInstrument: 'Outside micrometer' }), GAUGES)).toBe('mc')
    // Ø4.804-4.808 in ≈ 122 mm → no micrometer of that size: none, never the wrong one
    expect(pickGauge(d({ dimensionName: 'Ø4.804-4.808', unit: 'inch', nominalValue: null, upperLimit: '4.808', lowerLimit: '4.804', measuringInstrument: 'Micrometer' }), GAUGES)).toBeNull()
  })
  it('named instruments and plain sizes', () => {
    expect(pickGauge(d({ dimensionType: 'LENGTH', measuringInstrument: 'Height gauge' }), GAUGES)).toBe('hg')
    expect(pickGauge(d({ dimensionType: 'LENGTH' }), GAUGES)).toBe('vc')
    expect(pickGauge(d({ dimensionType: 'ANGLE', dimensionName: '90°', nominalValue: '90' }), GAUGES)).toBeNull()
  })
  it('a gauge out of calibration is not picked when a valid one exists', () => {
    const list = [{ ...g('old', 'Vernier 0-300', 'VERNIER', '0', '300'), calibrationStatus: 'OVERDUE' }, g('new', 'Vernier 0-300 B', 'VERNIER', '0', '300')]
    expect(pickGauge(d({ dimensionType: 'LENGTH' }), list)).toBe('new')
  })
})

describe('isoInsertCodes', () => {
  it('finds the ISO insert code in what the AI wrote', () => {
    expect(isoInsertCodes('CNMG 120408 + PCLNR 2525 P25')).toEqual(['CNMG120408'])
    expect(isoInsertCodes('CCMT 09T308 boring')).toEqual(['CCMT09T308'])
    expect(isoInsertCodes('16ER 12 UN threading insert')).toEqual(['16ER12UN'])
    expect(isoInsertCodes('Twist drill Ø19')).toEqual([])
  })
})

describe('thread gauges from the resolver (PI-1729: every thread got the first ring / plug)', () => {
  it('each thread gets its own gauge; an internal 2B thread gets a plug, never a ring', async () => {
    const { suggestInstrument, matchGauge } = await import('@/services/drawingNormalize/resolve')
    const crib = [...GAUGES, g('tp516', 'Thread plug 5/16-18 UNC-2B (GO/NO-GO)', 'THREAD PLUG')]
    const inst = (name: string) => suggestInstrument({ dimensionType: 'THREAD', dimensionName: name, gdtSymbol: null, featureKind: null, limitType: 'NONE', fitClass: null, nominal: null, band: null, surfaceFinishRa: null })
    expect(inst('4-7/8 - 12 UN-2B')).toContain('plug')
    expect(inst('6-15/16 - 12 UN-2A')).toContain('ring')
    expect(matchGauge(inst('4-7/8 - 12 UN-2B'), null, crib)).toBe('tp')
    expect(matchGauge(inst('6-15/16 - 12 UN-2A'), null, crib)).toBe('tr')
    expect(matchGauge(inst('5/16-18 UNC-2B'), null, crib)).toBe('tp516')
    expect(matchGauge(inst('3/8-16 UNC - 2B THRU'), null, crib)).toBe('tp38')
    // No gauge of that size: none, not another size's
    expect(matchGauge(inst('1/2-13 UNC-2B'), null, crib)).toBeNull()
  })
})
