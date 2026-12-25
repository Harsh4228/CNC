// Run: bun test tests/chatQuotesPlanning.test.ts   (from apps/api) — chat quotations steps 4 and 5
// (docs/chat-quotes.md): tool and insert cost per piece, market prices, material on the FULL input weight, the
// cheapest capable machine, the quote part's steps from the plan, what keeps a quotation from going out by itself,
// and that a Quick Quote made by hand keeps its price.
import { describe, test, expect, mock } from 'bun:test'
import {
  cheapestMachine, insertCostPerPiece, materialCostPerPiece, planGaps, planMaterialCost, planToolCost, pricePlanTool, quoteInputFromPlan,
  quoteStepsFromPlan, recost, sendBlockers, stepToolCost, toolCostPerPiece, toolsNote, type QuoteHead,
} from '../src/modules/chatQuotes/costing'
import { marketMaterial, marketTool, sizeFromText } from '../src/modules/chatQuotes/marketPrices'
import type { ChatQuotePlan, PlanStep, PlanTool } from '../src/modules/chatQuotes/types'

// The env must parse for the modules the last test loads; nothing connects (no database in these tests)
process.env.DATABASE_URL ??= 'postgres://x:y@127.0.0.1:1/none'
process.env.JWT_SECRET ??= 'x'.repeat(40)

const planned = (over: Partial<Parameters<typeof pricePlanTool>[0]>) => ({
  name: 'Tool', toolType: 'OTHER', specification: null, insertGrade: null, quantity: 1, expectedLifePieces: null, ...over,
})

describe('tool and insert cost per piece', () => {
  test('CNMG insert ₹420, 4 edges, 60 pcs per edge → ₹1.75 / pc', () => {
    expect(insertCostPerPiece(420, 4, 60)).toBe(1.75)
  })
  test('drill ₹950, life 800 pcs → ₹1.1875 / pc', () => {
    expect(toolCostPerPiece(950, 800)).toBe(1.1875)
  })
  test('a missing number gives no cost (never a made-up one)', () => {
    expect(toolCostPerPiece(950, null)).toBeNull()
    expect(insertCostPerPiece(420, 4, 0)).toBeNull()
  })
  test('a line with both a wearing tool and an insert pays both; a holder alone pays nothing', () => {
    // ₹420 / 4 / 60 = 1.75 + ₹950 / 800 = 1.1875
    expect(planToolCost({ quantity: 1, toolPrice: 950, lifePieces: 800, insertPrice: 420, insertEdges: 4, piecesPerEdge: 60 }).costPerPiece).toBe(2.9375)
    expect(planToolCost({ quantity: 1, toolPrice: null, lifePieces: null, insertPrice: null, insertEdges: null, piecesPerEdge: null })).toEqual({ costPerPiece: 0, missing: [] })
  })
})

describe('pricing a planned tool: shop master first, market price otherwise', () => {
  test('an insert with no master price gets the market CNMG price, marked MARKET', () => {
    const t = pricePlanTool(planned({ name: 'CNMG 120408 turning insert', toolType: 'TURNING_INSERT', specification: 'CNMG 120408 + PCLNR 2525' }), null, null)
    expect(t).toMatchObject({ insertPrice: 420, insertEdges: 4, piecesPerEdge: 60, toolPrice: null, costPerPiece: 1.75, priceSource: 'MARKET' })
  })
  test("the shop's insert price wins, with the AI's pieces per edge for this cut", () => {
    const t = pricePlanTool(planned({ name: 'CNMG 120408', toolType: 'TURNING_INSERT', expectedLifePieces: 50 }), null,
      { code: 'CNMG120408-PM', grade: 'P25', price: 380, edges: 4, piecesPerEdge: 70 })
    // ₹380 / 4 edges / 50 pcs = ₹1.90
    expect(t).toMatchObject({ insertCode: 'CNMG120408-PM', insertGrade: 'P25', insertPrice: 380, piecesPerEdge: 50, costPerPiece: 1.9, priceSource: 'MASTER' })
  })
  test("the shop's drill: ₹950 ÷ 800 pcs", () => {
    const t = pricePlanTool(planned({ name: 'Twist drill Ø8', toolType: 'DRILL' }), { code: 'DR-08', price: 950, lifePieces: 800, wears: true, insertPockets: null }, null)
    expect(t).toMatchObject({ toolCode: 'DR-08', toolPrice: 950, lifePieces: 800, costPerPiece: 1.1875, priceSource: 'MASTER' })
  })
  test('market drills by Ø: solid carbide unless HSS is written', () => {
    expect(pricePlanTool(planned({ name: 'Twist drill Ø8', toolType: 'DRILL' }), null, null)).toMatchObject({ toolPrice: 2200, lifePieces: 1500, costPerPiece: 1.4667, priceSource: 'MARKET' })
    expect(pricePlanTool(planned({ name: 'HSS drill Ø8', toolType: 'DRILL' }), null, null)).toMatchObject({ toolPrice: 130, lifePieces: 300, costPerPiece: 0.4333 })
  })
  test('a Ø63 face mill pays for its 5 inserts: 5 × ₹380 / 4 edges / 80 pcs = ₹5.9375', () => {
    const t = pricePlanTool(planned({ name: 'Face mill Ø63', toolType: 'FACE_MILL', specification: 'SEKT 1204' }), null, null)
    expect(t).toMatchObject({ quantity: 5, insertPrice: 380, insertEdges: 4, piecesPerEdge: 80, costPerPiece: 5.9375 })
  })
  test('a holder from the master with nothing that wears costs nothing', () => {
    expect(pricePlanTool(planned({ name: 'ER32 collet chuck' }), { code: 'CH-1', price: 6500, lifePieces: null, wears: false, insertPockets: null }, null))
      .toMatchObject({ costPerPiece: 0, toolPrice: null, insertPrice: null, priceSource: 'MASTER' })
  })
  test('market taps by thread size, end mills by Ø', () => {
    expect(marketTool({ toolType: 'TAP', name: 'Machine tap M10x1.5' })).toMatchObject({ toolPrice: 700, lifePieces: 600 })
    expect(marketTool({ toolType: 'END_MILL', name: 'End mill Ø12 4F carbide' })).toMatchObject({ toolPrice: 2800, lifePieces: 400 })
    expect(marketTool({ toolType: 'GROOVING', name: 'Grooving tool 3 mm' })).toMatchObject({ isInsert: true, insertPrice: 520, insertEdges: 2 })
    expect(marketTool({ toolType: 'THREADING', name: 'External threading', specification: '16ER 1.5ISO' })).toMatchObject({ insertPrice: 550, insertEdges: 3 })
    expect(sizeFromText('Twist drill Ø19')).toBe(19)
  })
})

describe('material on the full input weight', () => {
  test('Ø50 × 120 EN8: 1.849 kg × ₹78/kg = ₹144.22 (scrap never subtracted)', () => {
    expect(marketMaterial('EN8')?.ratePerKg).toBe(78)
    expect(materialCostPerPiece(1.849, 78)).toBe(144.22)
  })
  test('grades are told apart', () => {
    expect(marketMaterial('EN 8D')?.key).toBe('EN8D')
    expect(marketMaterial('EN-19')?.key).toBe('EN19')
    expect(marketMaterial('SS 304')?.key).toBe('SS304')
    expect(marketMaterial('AISI 316L')?.key).toBe('SS316')
    expect(marketMaterial('Al 6061-T6')?.key).toBe('AL6061')
    expect(marketMaterial('Mild steel')?.key).toBe('MS')
    expect(marketMaterial('Phosphor bronze')?.key).toBe('PHOSPHOR_BRONZE')
    expect(marketMaterial('unobtainium')).toBeNull()
  })
  test('without a weight or a rate there is no material cost', () => {
    expect(materialCostPerPiece(null, 78)).toBeNull()
    expect(materialCostPerPiece(1.849, null)).toBeNull()
  })
})

describe('the cheapest capable machine', () => {
  const vmcs = [
    { id: 'v1', code: 'VMC-01', rate: 650, maxTurningDiaMm: null },
    { id: 'v2', code: 'VMC-02', rate: 520, maxTurningDiaMm: null },
    { id: 'v3', code: 'VMC-03', rate: 0, maxTurningDiaMm: null },
  ]
  test('the lowest hour rate among machines that have one', () => {
    expect(cheapestMachine(vmcs, null)?.code).toBe('VMC-02')
  })
  test('a lathe too small for the bar is skipped', () => {
    const lathes = [{ id: 'l1', code: 'L-01', rate: 400, maxTurningDiaMm: 60 }, { id: 'l2', code: 'L-02', rate: 550, maxTurningDiaMm: 200 }]
    expect(cheapestMachine(lathes, 80)?.code).toBe('L-02')
    expect(cheapestMachine(lathes, 250)).toBeNull()
  })
  test('no machine rated: the first by code (its type rate prices it)', () => {
    expect(cheapestMachine([{ id: 'b', code: 'B', rate: 0, maxTurningDiaMm: null }, { id: 'a', code: 'A', rate: 0, maxTurningDiaMm: null }], null)?.code).toBe('A')
  })
})

const tool = (over: Partial<PlanTool>): PlanTool => ({
  name: 'Tool', toolType: 'OTHER', specification: null, toolCode: null, insertCode: null, insertGrade: null, quantity: 1,
  toolPrice: null, lifePieces: null, insertPrice: null, insertEdges: null, piecesPerEdge: null, costPerPiece: 0, priceSource: 'MARKET', ...over,
})
const step = (over: Partial<PlanStep>): PlanStep => ({
  sequence: 10, name: 'Step', operationType: 'MACHINING', machineType: 'LATHE', machineId: null, machineCode: null, isExternal: false,
  setupMin: 0, cycleMin: 0, loadMin: 0, unloadMin: 0, tools: [], toolCostPerPiece: 0, otherCost: 0, note: null, ...over,
})
const plan = (steps: PlanStep[], material: Partial<ChatQuotePlan['material']> = {}): ChatQuotePlan => recost({
  summary: '', rawMaterial: 'Ø50 × 120 EN8', assumptions: [], steps, generatedAt: '2026-12-25T00:00:00.000Z',
  material: { name: 'EN8', ratePerKg: 78, rateSource: 'MARKET', inputWeightKg: 1.849, costPerPiece: null, ...material },
})
const LATHE = '11111111-1111-4111-8111-111111111111'
const rates = [{ machineType: 'LATHE', rate: 600 }, { machineType: 'VMC', rate: 720 }, { machineType: 'HMC', rate: null }]

const sample = plan([
  step({
    sequence: 10, name: 'CNC turning', machineType: 'LATHE', machineId: LATHE, machineCode: 'L-02', setupMin: 30, cycleMin: 4.5, loadMin: 0.5,
    tools: [
      tool({ name: 'CNMG 120408', toolType: 'TURNING_INSERT', insertPrice: 420, insertEdges: 4, piecesPerEdge: 60, priceSource: 'MARKET' }),
      tool({ name: 'Ø8 drill', toolType: 'DRILL', toolPrice: 950, lifePieces: 800, priceSource: 'MASTER' }),
    ],
  }),
  step({ sequence: 20, name: 'VMC milling', machineType: 'VMC', cycleMin: 3, unloadMin: 0.5, loadMin: 0.5 }),
  step({ sequence: 30, name: 'Zinc plating', operationType: 'EXTERNAL', machineType: 'OTHER', isExternal: true, otherCost: 6, note: 'Outside work — V-07 Shine Platers' }),
  step({ sequence: 40, name: 'Final inspection', operationType: 'INSPECTION', machineType: 'INSPECTION', cycleMin: 2 }),
])

describe('the plan as a quote part', () => {
  test('re-costing adds up the tools and the material', () => {
    expect(sample.steps[0].tools.map(t => t.costPerPiece)).toEqual([1.75, 1.1875])
    expect(sample.steps[0].toolCostPerPiece).toBe(2.9375)
    expect(stepToolCost(sample.steps[0].tools)).toBe(2.9375)
    expect(sample.material.costPerPiece).toBe(144.22)
  })
  test('steps: machine time by the machine, a type without machine at the type rate, outside work by its price', () => {
    const s = quoteStepsFromPlan(sample, rates)
    expect(s[0]).toMatchObject({ name: 'CNC turning', machineId: LATHE, setupMin: 30, cycleMin: 4.5, loadMin: 0.5, otherCost: 2.94, machinePrice: null })
    expect(s[0].otherCostNote).toBe('Tools: CNMG 120408 (market), Ø8 drill')
    // VMC has no machine: 4 min × ₹720/h = ₹48, written as the step's machine price
    expect(s[1]).toMatchObject({ machineId: null, machinePrice: 48, otherCost: 0 })
    expect(s[2]).toMatchObject({ machineId: null, machinePrice: 0, cycleMin: 0, otherCost: 6, otherCostNote: 'Outside work — V-07 Shine Platers' })
    // hand work: no machine price, the labour rate prices it
    expect(s[3]).toMatchObject({ machineId: null, machinePrice: null, cycleMin: 2 })
  })
  test('the tools note fits the quote column', () => {
    expect(toolsNote([])).toBeNull()
    expect(toolsNote(Array.from({ length: 40 }, (_, i) => ({ name: `Special form tool number ${i}`, priceSource: 'MARKET' as const })))!.length).toBe(255)
  })
  test('approving keeps everything the engineer set on the quote part, only material and steps change', () => {
    const head: QuoteHead = {
      leadName: 'Acme Gears', customerId: null, contactName: 'R. Shah', contactPhone: '9800000000', contactEmail: null, leadAddress: null,
      itemName: 'Shaft', partNo: 'SH-12', drawingNo: null, material: 'EN8', qty: 500, materialCostPerPiece: '120.00', otherCostPerPiece: '3.50',
      otherCostNote: 'Packing', perPieceCharges: [{ name: 'Packing', amount: 2 }], oneTimeCharges: [{ name: 'Fixture', amount: 4500 }],
      marginPct: '18.00', gstPct: '18.00', validityDays: 30, notes: 'Prices ex-works', status: 'SENT',
    }
    const input = quoteInputFromPlan(head, sample, rates, 'DRG-778')
    expect(input).toMatchObject({
      leadName: 'Acme Gears', contactName: 'R. Shah', qty: 500, otherCostPerPiece: 3.5, otherCostNote: 'Packing', marginPct: 18, gstPct: 18,
      validityDays: 30, notes: 'Prices ex-works', status: 'SENT', perPieceCharges: head.perPieceCharges, oneTimeCharges: head.oneTimeCharges,
      drawingNo: 'DRG-778', materialCostPerPiece: 144.22,
    })
    expect(input.steps).toHaveLength(4)
    // a plan with no material price keeps the material cost typed on the quote part
    expect(quoteInputFromPlan(head, plan(sample.steps, { ratePerKg: null }), rates, null).materialCostPerPiece).toBe(120)
  })
})

describe('what keeps the quotation from going out by itself', () => {
  test('a fully priced plan has no gaps', () => {
    expect(planGaps(sample, rates)).toEqual([])
    expect(sendBlockers({ requestOpen: true, connected: true, drawingApproved: true, price: 243.79, quoteWarnings: [], gaps: [] })).toEqual([])
  })
  test('unpriced work is named: material, outside work, a type with no machine and no rate, a tool missing a number', () => {
    const gaps = planGaps(plan([
      step({ sequence: 10, name: 'HMC boring', machineType: 'HMC', cycleMin: 6 }),
      step({ sequence: 20, name: 'Heat treatment', isExternal: true, operationType: 'EXTERNAL' }),
      step({ sequence: 30, name: 'Turning', machineId: LATHE, cycleMin: 3, tools: [tool({ name: 'Ø6 drill', toolPrice: 1600, lifePieces: null })] }),
    ], { ratePerKg: null, inputWeightKg: null }), rates)
    expect(gaps).toEqual([
      'Material EN8 has no ₹/kg — type it',
      'The input weight of one piece is not known — type it (kg)',
      'Step 10 HMC boring: no HMC machine and no HMC hour rate — its time is not priced',
      "Step 20 Heat treatment: outside work has no price — type the vendor's ₹ per piece",
      'Step 30 Turning: Ø6 drill has no life (pieces)',
    ])
  })
  test('job work: the customer supplies the material — nothing charged, nothing about material missing', () => {
    const jobWork = plan(sample.steps, { ratePerKg: null, inputWeightKg: null, suppliedByCustomer: true })
    expect(planGaps(jobWork, rates)).toEqual([])
    expect(planMaterialCost({ inputWeightKg: 1.2, ratePerKg: 260, suppliedByCustomer: true })).toBe(0)
    expect(planMaterialCost({ inputWeightKg: 1.2, ratePerKg: 260 })).toBe(312)
    // recost keeps it at 0 and the quote part gets no material
    expect(recost(jobWork).material.costPerPiece).toBe(0)
    const head: QuoteHead = {
      leadName: 'Acme Gears', customerId: null, contactName: null, contactPhone: null, contactEmail: null, leadAddress: null,
      itemName: 'Shaft', partNo: null, drawingNo: null, material: 'EN8', qty: 100, materialCostPerPiece: '0', otherCostPerPiece: '0',
      otherCostNote: null, perPieceCharges: [], oneTimeCharges: [], marginPct: '20', gstPct: '18', validityDays: 15, notes: null, status: 'DRAFT',
    }
    expect(quoteInputFromPlan(head, recost(jobWork), rates, null).materialCostPerPiece).toBe(0)
  })
  test('closed request, no CellMate, no price and the quote part warnings all stop it', () => {
    expect(sendBlockers({ requestOpen: false, connected: false, drawingApproved: false, price: 0, quoteWarnings: ['Turning: the machine has no hour rate yet — its time is not priced'], gaps: ['x'] })).toEqual([
      'The request is closed', 'The drawing is not approved yet', 'CellMate is not connected (Admin → CellMate)', 'The quote has no price yet',
      'Turning: the machine has no hour rate yet — its time is not priced', 'x',
    ])
  })
  test('a question waiting in chat (NEED_INFO) stops it even when everything is priced', () => {
    expect(sendBlockers({ requestOpen: true, waitingForAnswer: true, connected: true, drawingApproved: true, price: 243.79, quoteWarnings: [], gaps: [] }))
      .toEqual(["Waiting for the requester's answer to your question in chat"])
  })
})

// A Quick Quote priced by hand (no plan) must keep exactly its price: the planning code never touches it. Machine rates
// and costing settings come from the database, so they are replaced here with fixed numbers, and put back afterwards.
describe('a Quick Quote made by hand', () => {
  test('keeps its price with the routing code loaded', async () => {
    const ratesPath = '../src/modules/master/machineRates'
    const settingsPath = '../src/services/costingSettings'
    const realRates = { ...(await import(ratesPath)) }
    const realSettings = { ...(await import(settingsPath)) }
    mock.module(ratesPath, () => ({
      ...realRates,
      getMachineTypeRates: async () => [{
        machineType: 'LATHE', name: 'CNC lathe', rate: 600, source: 'FIXED', averageRate: null, fixedRate: 600, setupRate: null, machineCount: 1, unratedCount: 0,
        machines: [{ id: LATHE, code: 'L-02', name: 'Lathe 2', rate: 600, setupRate: null }],
      }],
    }))
    mock.module(settingsPath, () => ({ ...realSettings, getCostingSettings: async () => ({ ...realSettings.COSTING_DEFAULTS, labourRatePerHour: 180 }) }))
    try {
      const { priceQuote } = await import('../src/modules/sales/quickQuotes')
      const quote = { qty: 100, materialCostPerPiece: '144.22', otherCostPerPiece: '0', marginPct: '20', perPieceCharges: [], oneTimeCharges: [], gstPct: '18' }
      const steps = [
        { name: 'CNC turning', machineId: LATHE, setupMin: 30, cycleMin: 4.5, loadMin: 0.5, unloadMin: 0, otherCost: 2.94, machinePrice: null },
        { name: 'Final inspection', machineId: null, setupMin: 0, cycleMin: 2, loadMin: 0, unloadMin: 0, otherCost: 0, machinePrice: null },
      ]
      const before = await priceQuote(quote, steps)
      await import('../src/modules/chatQuotes/planning')
      const after = await priceQuote(quote, steps)
      expect(after).toEqual(before)
      // 5 min × ₹600/h = ₹50 + ₹2.94 tools; 2 min × ₹180/h = ₹6; material ₹144.22 → cost ₹203.16; +20% = ₹243.79
      expect(before.cost).toBe(203.16)
      expect(before.price).toBe(243.79)
      expect(before.warnings).toEqual([])
    } finally {
      mock.module(ratesPath, () => realRates)
      mock.module(settingsPath, () => realSettings)
    }
  })
})

describe('the whole request shown to staff', () => {
  const plan = {
    summary: 's', rawMaterial: 'EN8 Ø50', assumptions: [], generatedAt: '2026-12-25T00:00:00Z',
    material: { name: 'EN8', ratePerKg: 78, rateSource: 'MARKET', inputWeightKg: 1.849, costPerPiece: 144.22 },
    steps: [{
      sequence: 10, name: 'Turning', operationType: 'TURNING', machineType: 'CNC_LATHE', machineId: null, machineCode: null, isExternal: false,
      setupMin: 30, cycleMin: 4, loadMin: 0, unloadMin: 0, toolCostPerPiece: 1.75, otherCost: 0, note: null,
      tools: [{ name: 'CNMG 120408', toolType: 'TURNING_INSERT', specification: null, toolCode: null, insertCode: null, insertGrade: null, quantity: 1,
        toolPrice: null, lifePieces: null, insertPrice: 420, insertEdges: 4, piecesPerEdge: 60, costPerPiece: 1.75, priceSource: 'MARKET' }],
    }],
  } as ChatQuotePlan
  test('without costing.view: no tool, insert or material money; weights and times stay', async () => {
    const { requestForViewer } = await import('../src/modules/chatQuotes/planning')
    const seen = requestForViewer({ id: 'r1', plan }, false)
    const p = seen.plan!
    expect(p.material).toMatchObject({ ratePerKg: null, costPerPiece: null, inputWeightKg: 1.849 })
    expect(p.steps[0]).toMatchObject({ toolCostPerPiece: null, otherCost: null, cycleMin: 4 })
    expect(p.steps[0].tools[0]).toMatchObject({ insertPrice: null, costPerPiece: null, insertEdges: 4 })
    expect(JSON.stringify(seen)).not.toContain('144.22')
  })
  test('with costing.view, or with no plan: the request as it is', async () => {
    const { requestForViewer } = await import('../src/modules/chatQuotes/planning')
    const r = { id: 'r1', plan }
    expect(requestForViewer(r, true)).toBe(r)
    const none = { id: 'r2', plan: null }
    expect(requestForViewer(none, false)).toBe(none)
  })
})