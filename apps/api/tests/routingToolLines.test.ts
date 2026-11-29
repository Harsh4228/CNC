// Run: bun test tests/routingToolLines.test.ts   (from apps/api)
// Routing tool lines: tools cost by their life, inserts by their edges; one tool per pocket.
import { test, expect, describe } from 'bun:test'
import { toolLineCost, type ToolLineInput } from '../src/modules/sales/toolLineCost'
import { routingFileParams, routingOperationLine } from '../src/modules/master/master.validation'

const UUID = '11111111-1111-4111-8111-111111111111'
const line = (over: Partial<ToolLineInput>): ToolLineInput => ({
  quantity: 1, stepLife: null, typedCostPerPiece: null, toolPrice: null, toolLife: null, toolWears: true, insert: null, ...over,
})

describe('tool line cost', () => {
  test('the tool ₹ per piece typed on the setup is used as it is, the insert by its corners', () => {
    const c = toolLineCost(line({ toolPerPiece: 11, toolPrice: 10000, toolLife: 10, toolWears: false, insert: { price: 50, edges: 2, piecesPerEdge: 2, perTool: 2 } }))
    expect(c.costPerPiece).toBe(36)
    expect(c.missing).toEqual([])
  })
  test('a face mill holding 6 inserts pays for 6 inserts', () => {
    // ₹420 insert, 4 edges, 200 pcs per edge = ₹0.525 per insert per piece; 6 inserts = ₹3.15
    const c = toolLineCost(line({ toolPrice: 9000, toolLife: 50000, toolWears: false, insert: { price: 420, edges: 4, piecesPerEdge: 200, perTool: 6 } }))
    expect(c.costPerPiece).toBe(3.15)
    expect(toolLineCost(line({ toolWears: false, insert: { price: 420, edges: 4, piecesPerEdge: 200, perTool: null } })).costPerPiece).toBe(0.525)
  })
  test('a tool without an insert: price ÷ life', () => {
    const c = toolLineCost(line({ toolPrice: 1800, toolLife: 600 }))
    expect(c.source).toBe('LIFE')
    expect(c.costPerPiece).toBe(3)
  })

  test('without an insert the step life replaces the tool life', () => {
    expect(toolLineCost(line({ toolPrice: 1800, toolLife: 600, stepLife: 300 })).costPerPiece).toBe(6)
  })

  test('a holder with an insert pays only for the insert: price ÷ edges ÷ pieces per edge', () => {
    const c = toolLineCost(line({ toolPrice: 6500, toolLife: 20000, toolWears: false, stepLife: 150, insert: { price: 420, edges: 6, piecesPerEdge: null } }))
    expect(c.source).toBe('INSERT')
    expect(c.insertCostPerEdge).toBe(70)
    expect(c.piecesPerEdge).toBe(150)
    expect(c.costPerPiece).toBe(0.4667)
  })

  test('more edges make the same insert cheaper per piece', () => {
    const at = (edges: number) => toolLineCost(line({ toolWears: false, stepLife: 100, insert: { price: 400, edges, piecesPerEdge: null } })).costPerPiece
    expect(at(2)).toBe(2)
    expect(at(4)).toBe(1)
  })

  test('with an insert the step number is pieces per edge, not the tool life', () => {
    const c = toolLineCost(line({ toolPrice: 1000, toolLife: 500, stepLife: 100, insert: { price: 400, edges: 4, piecesPerEdge: null } }))
    expect(c.lifePieces).toBe(500)
    expect(c.costPerPiece).toBe(3)   // tool 1000 ÷ 500 = 2, insert 400 ÷ 4 ÷ 100 = 1
  })

  test('the insert master gives pieces per edge when the step has none', () => {
    expect(toolLineCost(line({ toolWears: false, insert: { price: 400, edges: 4, piecesPerEdge: 50 } })).costPerPiece).toBe(2)
  })

  test('a holder alone is not charged', () => {
    const c = toolLineCost(line({ toolPrice: 6500, toolLife: 20000, toolWears: false }))
    expect(c.source).toBe('HOLDER')
    expect(c.costPerPiece).toBe(0)
  })

  test('quantity multiplies both parts', () => {
    expect(toolLineCost(line({ quantity: 2, toolPrice: 1000, toolLife: 500, stepLife: 100, insert: { price: 400, edges: 4, piecesPerEdge: null } })).costPerPiece).toBe(6)
  })

  test('a typed ₹/pc wins over everything', () => {
    const c = toolLineCost(line({ typedCostPerPiece: 9, toolPrice: 1000, toolLife: 500, insert: { price: null, edges: 1, piecesPerEdge: null } }))
    expect(c.source).toBe('DIRECT')
    expect(c.costPerPiece).toBe(9)
    expect(c.missing).toEqual([])
  })

  test('what is missing is named, never silently priced as 0', () => {
    expect(toolLineCost(line({ toolLife: 500 })).missing).toEqual(['no price'])
    expect(toolLineCost(line({ toolPrice: 500 })).missing).toEqual(['no life (pieces)'])
    const noEdgeLife = toolLineCost(line({ toolWears: false, insert: { price: 400, edges: 4, piecesPerEdge: null } }))
    expect(noEdgeLife.source).toBe('MISSING')
    expect(noEdgeLife.missing).toEqual(['no pieces per edge'])
  })
})

describe('routing step validation', () => {
  const step = (tools: unknown[]) => routingOperationLine.safeParse({ operationId: UUID, tools })

  test('an insert needs pieces per edge', () => {
    expect(step([{ toolId: UUID, insertId: UUID }]).success).toBe(false)
    expect(step([{ toolId: UUID, insertId: UUID, expectedLifePieces: 150 }]).success).toBe(true)
  })

  test('…unless the ₹/pc is typed', () => {
    expect(step([{ toolId: UUID, insertId: UUID, costPerPiece: 2 }]).success).toBe(true)
  })

  test('a tool without an insert does not', () => {
    expect(step([{ toolId: UUID }]).success).toBe(true)
  })

  test('one tool per pocket', () => {
    expect(step([{ toolId: UUID, toolPosition: 'T01' }, { toolId: UUID, toolPosition: 't01' }]).success).toBe(false)
    expect(step([{ toolId: UUID, toolPosition: 'T01' }, { toolId: UUID, toolPosition: 'T02' }, { toolId: UUID }, { toolId: UUID }]).success).toBe(true)
  })

  test('only known file kinds', () => {
    expect(routingFileParams.safeParse({ id: UUID, kind: 'setup-sheet' }).success).toBe(true)
    expect(routingFileParams.safeParse({ id: UUID, kind: 'passwords' }).success).toBe(false)
  })
})
