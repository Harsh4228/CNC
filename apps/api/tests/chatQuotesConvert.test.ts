// Run: bun test tests/chatQuotesConvert.test.ts — chat quotations step 6 (docs/chat-quotes.md): a won quote becomes an
// item. The drawing number, the approved dimensions as drawing rows, which routing step each plan step became, and
// the split of the plan's tools into master tools (put on the routing) and typed tools (listed for the toolroom).
import { describe, test, expect } from 'bun:test'
import { dimensionRows, drawingNumberFor, matchPlanSteps, planCodes, splitPlanTools } from '../src/modules/chatQuotes/convert'
import type { ChatQuotePlan, PlanStep, PlanTool, ReadingDimension } from '../src/modules/chatQuotes/types'

const tool = (o: Partial<PlanTool>): PlanTool => ({
  name: 'Tool', toolType: 'TURNING', specification: null, toolCode: null, insertCode: null, insertGrade: null, quantity: 1,
  toolPrice: null, lifePieces: null, insertPrice: null, insertEdges: null, piecesPerEdge: null, costPerPiece: 0, priceSource: 'MARKET', ...o,
})
const step = (sequence: number, name: string, tools: PlanTool[]): PlanStep => ({
  sequence, name, operationType: 'MACHINING', machineType: 'CNC_LATHE', machineId: null, machineCode: null, isExternal: false,
  setupMin: 30, cycleMin: 2.5, loadMin: 0.3, unloadMin: 0.2, tools, toolCostPerPiece: 0, otherCost: 0, note: null,
})
const plan = (steps: PlanStep[]): ChatQuotePlan => ({
  summary: '', rawMaterial: 'EN8 Ø40 bar', assumptions: [], steps,
  material: { name: 'EN8', ratePerKg: 78, rateSource: 'MASTER', inputWeightKg: 0.62, costPerPiece: 48.36 }, generatedAt: '2026-12-20T10:00:00Z',
})

describe('drawing number', () => {
  test('the number read from the drawing wins, then the part no, then the quote part, then the request no', () => {
    expect(drawingNumberFor({ readingNo: ' DRG-1001 ', partNo: 'P-7', requestNo: 'CQ-26-00001' })).toBe('DRG-1001')
    expect(drawingNumberFor({ readingNo: '', partNo: 'P-7', requestNo: 'CQ-26-00001' })).toBe('P-7')
    expect(drawingNumberFor({ readingNo: null, partNo: null, quoteDrawingNo: 'QD-3', quotePartNo: 'QP-3', requestNo: 'CQ-26-00001' })).toBe('QD-3')
    expect(drawingNumberFor({ quotePartNo: 'QP-3', requestNo: 'CQ-26-00001' })).toBe('QP-3')
    expect(drawingNumberFor({ requestNo: 'CQ-26-00001' })).toBe('CQ-26-00001')
  })
  test('never longer than the drawing number column', () => {
    expect(drawingNumberFor({ readingNo: 'X'.repeat(150), requestNo: 'CQ-26-00001' })).toHaveLength(100)
  })
})

describe('approved dimensions → drawing rows', () => {
  const dim = (o: Partial<ReadingDimension>): ReadingDimension => ({
    ref: 'D1', balloonNo: '1', dimensionName: 'Ø25 h7', featureDescription: 'Bearing seat', dimensionType: 'DIAMETER', nominalValue: '25',
    toleranceText: 'h7', limitType: 'BILATERAL', upperLimit: '25.000', lowerLimit: '24.979', unit: 'mm', quantity: 1, isCritical: true,
    gdtSymbol: null, datumReference: null, surfaceFinishRa: '0.8', measuringInstrument: 'Micrometer 0-25', ...o,
  })
  const at = new Date('2026-12-21T09:30:00Z')

  test('values and limits are copied as read; the engineer\'s approval is the rows\' verification', () => {
    const [row] = dimensionRows({ source: 'AI', dimensions: [dim({})] }, 'rev-1', { at, by: 'eng-1' })
    expect(row).toMatchObject({
      revisionId: 'rev-1', balloonNo: '1', dimensionName: 'Ø25 h7', dimensionType: 'DIAMETER', nominalValue: '25',
      limitType: 'BILATERAL', upperLimit: '25.000', lowerLimit: '24.979', isCritical: true, source: 'AI', verifiedAt: at, verifiedBy: 'eng-1',
    })
  })
  test('a typed reading gives manual rows; an unknown type is OTHER; an unknown limit type is dropped', () => {
    const [row] = dimensionRows({ source: 'MANUAL', dimensions: [dim({ dimensionType: 'surface', limitType: 'weird' })] }, 'rev-1', { at, by: null })
    expect(row.source).toBe('MANUAL')
    expect(row.dimensionType).toBe('OTHER')
    expect(row.limitType).toBeNull()
  })
  test('lowercase types are accepted, a missing name / quantity / unit gets a safe value, long text is cut', () => {
    const [row] = dimensionRows({ source: 'REUSED', dimensions: [dim({ dimensionType: 'thread', dimensionName: '', quantity: 0, unit: '', balloonNo: '123456789012' })] }, 'rev-1', { at, by: null })
    expect(row.dimensionType).toBe('THREAD')
    expect(row.dimensionName).toBe('Unnamed')
    expect(row.quantity).toBe(1)
    expect(row.unit).toBe('mm')
    expect(row.balloonNo).toHaveLength(10)
    expect(row.source).toBe('AI')
  })
  test('no dimensions, no rows', () => {
    expect(dimensionRows({ source: 'AI', dimensions: [] }, 'rev-1', { at, by: null })).toEqual([])
  })
})

describe('plan steps → routing steps', () => {
  const routing = [
    { id: 'op-30', sequence: 30, name: 'Deburring' },
    { id: 'op-10', sequence: 10, name: 'CNC turning' },
    { id: 'op-20', sequence: 20, name: 'VMC drilling' },
  ]
  test('by name (case and spaces do not matter)', () => {
    expect(matchPlanSteps([{ sequence: 1, name: 'cnc  Turning' }, { sequence: 2, name: 'VMC drilling' }], routing)).toEqual(['op-10', 'op-20'])
  })
  test('same number of steps: the rest by position', () => {
    expect(matchPlanSteps([{ sequence: 1, name: 'Turning OP10' }, { sequence: 2, name: 'VMC drilling' }, { sequence: 3, name: 'Deburr' }], routing))
      .toEqual(['op-10', 'op-20', 'op-30'])
  })
  test('different number of steps: an unknown name is not found', () => {
    expect(matchPlanSteps([{ sequence: 1, name: 'Grinding' }, { sequence: 2, name: 'Deburring' }], routing)).toEqual([null, 'op-30'])
  })
  test('one routing step is never taken twice', () => {
    expect(matchPlanSteps([{ sequence: 1, name: 'Deburring' }, { sequence: 2, name: 'Deburring' }], routing)).toEqual(['op-30', null])
  })
})

describe('tools: master ones on the routing, the rest for the toolroom', () => {
  const toolIds = new Map([['ttj-2525', 'tool-1'], ['drl-8.5', 'tool-2']])
  const insertIds = new Map([['cnmg120408-pm', 'ins-1']])
  const p = plan([
    step(1, 'CNC turning', [
      tool({ name: 'OD turning holder', toolCode: 'TTJ-2525', insertCode: 'CNMG120408-PM', insertGrade: 'P25', piecesPerEdge: 120, lifePieces: 9000 }),
      tool({ name: 'OD turning holder', toolCode: 'ttj-2525', insertCode: 'cnmg120408-pm', quantity: 2 }),
      tool({ name: 'Grooving tool 3 mm', toolType: 'GROOVING', specification: '3 mm wide' }),
    ]),
    step(2, 'VMC drilling', [
      tool({ name: 'Drill Ø8.5', toolType: 'DRILL', toolCode: 'DRL-8.5', lifePieces: 1500 }),
      tool({ name: 'Tap M10', toolType: 'TAP', toolCode: 'TAP-M10' }),
      tool({ name: 'Spot drill', toolType: 'DRILL', toolCode: 'DRL-8.5', insertCode: 'XOMT-0602', quantity: 1 }),
    ]),
    step(3, 'Laser marking', [tool({ name: 'Drill Ø8.5', toolCode: 'DRL-8.5' })]),
  ])

  test('the codes looked up in the masters, once each, in lower case', () => {
    expect(planCodes(p)).toEqual({ tools: ['ttj-2525', 'drl-8.5', 'tap-m10'], inserts: ['cnmg120408-pm', 'xomt-0602'] })
    expect(planCodes(null)).toEqual({ tools: [], inserts: [] })
  })

  test('master tools go on their steps, the same tool + insert twice on a step is one line', () => {
    const r = splitPlanTools(p, toolIds, insertIds, ['op-10', 'op-20', null])
    expect(r.links).toEqual([
      // With an insert the life is the pieces per edge; the codes match whatever their case
      { routingOperationId: 'op-10', toolId: 'tool-1', insertId: 'ins-1', quantity: 3, expectedLifePieces: 120, insertGrade: 'P25' },
      // Drill Ø8.5 and the spot drill (its insert is not in the master, so the drill goes on without it) are one line
      { routingOperationId: 'op-20', toolId: 'tool-2', insertId: null, quantity: 2, expectedLifePieces: 1500, insertGrade: null },
    ])
  })

  test('typed tools are never made: they are listed for the toolroom with the reason', () => {
    const r = splitPlanTools(p, toolIds, insertIds, ['op-10', 'op-20', null])
    expect(r.toolroom.map((t) => [t.step, t.name, t.reason])).toEqual([
      ['1 · CNC turning', 'Grooving tool 3 mm', 'NO_CODE'],
      ['2 · VMC drilling', 'Tap M10', 'TOOL_NOT_IN_MASTER'],
      ['2 · VMC drilling', 'Spot drill', 'INSERT_NOT_IN_MASTER'],
    ])
    expect(r.toolroom[0]).toMatchObject({ toolType: 'GROOVING', specification: '3 mm wide', toolCode: null, quantity: 1 })
  })

  test('a master tool whose step is not in the routing is listed to add by hand', () => {
    const r = splitPlanTools(p, toolIds, insertIds, ['op-10', 'op-20', null])
    expect(r.unattached).toEqual([expect.objectContaining({ step: '3 · Laser marking', name: 'Drill Ø8.5', toolCode: 'DRL-8.5', reason: 'STEP_NOT_FOUND' })])
  })

  test('without a routing (the card before Convert): only the toolroom list', () => {
    const r = splitPlanTools(p, toolIds, insertIds, null)
    expect(r.links).toEqual([])
    expect(r.unattached).toEqual([])
    expect(r.toolroom).toHaveLength(3)
  })

  test('no plan: nothing to link, nothing to add', () => {
    expect(splitPlanTools(null, toolIds, insertIds, [])).toEqual({ links: [], toolroom: [], unattached: [] })
  })
})
