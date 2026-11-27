// Tools of an AI process plan → the tool master and each routing step's tool list.
// Every planned cutting tool is matched to the master (the code the AI picked, else the same name / spec) or
// created there, then linked to its step. Measuring instruments are not tools (they belong to gauges).
import { asc } from 'drizzle-orm'
import { db } from '@/config/database'
import { tools, operationTools, cuttingInserts } from '@/db/schema'
import type { PlannedTool } from '@/services/ai.service'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
type OpToolRow = Omit<typeof operationTools.$inferInsert, 'routingOperationId'>

const INSTRUMENT = /\b(cmm|vernier|caliper|calliper|micrometer|gauge|gage|height master|surface plate|dial indicator|profile projector|go[ /-]?no[ /-]?go)\b/i

/** CMM, vernier, plug gauge… — checked with gauges, never a cutting tool. */
export const isInstrument = (t: Pick<PlannedTool, 'name' | 'toolType'>) => t.toolType === 'OTHER' && INSTRUMENT.test(t.name)

/** Plans made before tools were structured: "T01 CNMG 120408 roughing insert, PCLNR 2525 holder". */
export const legacyTool = (line: string): PlannedTool => {
  const m = line.trim().match(/^(T\d{1,3})\b[\s:.-]*(.*)$/i)
  const name = (m ? m[2] : line).trim() || line.trim()
  return {
    position: m ? m[1].toUpperCase() : null, existingToolCode: null, existingInsertCode: null, name, toolType: 'OTHER', specification: null,
    insertGrade: null, quantity: 1, expectedLifePieces: null, cuttingSpeedMmin: null, feedMmRev: null,
  }
}

const norm = (v: string | null | undefined) => (v ?? '').toUpperCase().replace(/[^A-Z0-9.]+/g, '')

/** ISO insert codes in a text: "CNMG 120408", "CCMT 09T308", "16ER 12UN" → CNMG120408, CCMT09T308, 16ER12UN */
export const isoInsertCodes = (text: string | null | undefined): string[] => {
  const t = (text ?? '').toUpperCase().replace(/[\s-]+/g, '')
  return [...new Set([
    ...[...t.matchAll(/[A-Z]{4}\d{2}[0-9T]\d{3}/g)].map(m => m[0]),
    ...[...t.matchAll(/\d{2}[EI][RL](?:\d+(?:\.\d+)?)?(?:UN|ISO|NPT|BSPT|W)?/g)].map(m => m[0]).filter(c => c.length > 4),
  ])]
}
const str = (v: number | null | undefined) => (v == null || !isFinite(v) ? null : String(v))

/** Next free TOOLnnn code (TOOL001, TOOL002, …). */
const nextCodes = (existing: string[]) => {
  let n = existing.reduce((max, c) => Math.max(max, Number(c.match(/^TOOL(\d+)$/i)?.[1] ?? 0)), 0)
  return () => `TOOL${String(++n).padStart(3, '0')}`
}

/**
 * Resolves the plan's tools inside the confirm transaction. Returns, per planned operation (same order), the
 * operation_tools rows to insert (without routingOperationId) and the instruments that were left out.
 */
export const resolvePlanTools = async (tx: Tx, plannedOps: { tools: PlannedTool[] }[]) => {
  const master = await tx.select({ id: tools.id, code: tools.code, name: tools.name, specification: tools.specification })
    .from(tools).orderBy(asc(tools.code))
  const inserts = await tx.select({ id: cuttingInserts.id, code: cuttingInserts.code, name: cuttingInserts.name })
    .from(cuttingInserts).orderBy(asc(cuttingInserts.code))
  // The insert the tool carries: the code the AI picked, else the same ISO code in the tool's text
  const findInsert = (t: PlannedTool) => {
    if (t.existingInsertCode) {
      const byCode = inserts.find(i => i.code.toUpperCase() === t.existingInsertCode!.trim().toUpperCase())
      if (byCode) return byCode
    }
    const codes = isoInsertCodes(`${t.specification ?? ''} ${t.name}`)
    return codes.length ? inserts.find(i => codes.some(c => norm(`${i.code} ${i.name}`).includes(c))) : undefined
  }
  const nextCode = nextCodes(master.map(t => t.code))
  const created: string[] = []

  const find = (t: PlannedTool) =>
    (t.existingToolCode && master.find(m => m.code.toUpperCase() === t.existingToolCode!.trim().toUpperCase()))
    || master.find(m => norm(m.name) === norm(t.name))
    || (t.specification ? master.find(m => m.specification && norm(m.specification) === norm(t.specification)) : undefined)

  const perOp: { rows: OpToolRow[]; instruments: string[] }[] = []
  for (const op of plannedOps) {
    const rows: OpToolRow[] = []
    const instruments: string[] = []
    for (const t of op.tools) {
      if (!t.name.trim()) continue
      if (isInstrument(t)) { instruments.push(t.name.trim()); continue }
      let tool = find(t)
      if (!tool) {
        const life = t.expectedLifePieces && t.expectedLifePieces > 0 ? String(t.expectedLifePieces) : null
        ;[tool] = await tx.insert(tools).values({
          code: nextCode(), name: t.name.trim().slice(0, 255), toolType: t.toolType === 'OTHER' ? null : t.toolType,
          specification: t.specification?.trim().slice(0, 255) || null, lifeUnit: 'PIECES',
          totalLife: life, currentLifeRemaining: life, isActive: true,
        }).returning({ id: tools.id, code: tools.code, name: tools.name, specification: tools.specification })
        master.push(tool)
        created.push(`${tool.code} ${tool.name}`)
      }
      const insert = findInsert(t)
      rows.push({
        toolId: tool.id,
        insertId: insert?.id ?? null,
        toolPosition: t.position?.trim().slice(0, 20) || null,
        // Text only when no insert of the master is linked (the screen shows "was typed as")
        insertGrade: insert ? null : [t.specification, t.insertGrade].filter(Boolean).join(' ').slice(0, 100) || null,
        quantity: Math.max(1, Math.round(t.quantity || 1)),
        expectedLifePieces: t.expectedLifePieces && t.expectedLifePieces > 0 ? Math.round(t.expectedLifePieces) : null,
        cuttingSpeedMmin: str(t.cuttingSpeedMmin),
        feedMmRev: str(t.feedMmRev),
      })
    }
    perOp.push({ rows, instruments })
  }
  return { perOp, created }
}
