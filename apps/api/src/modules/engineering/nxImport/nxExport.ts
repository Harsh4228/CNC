// The file the NX journal writes (nxExportJournal.ts): the part's CAM work as data. Read here, tolerant of what a
// given NX version could not answer — every number may be missing, a wrong shape is dropped instead of failing the
// whole file, and what is missing stays missing (the plan estimates it and says so).
import { z } from 'zod'
import { NX_EXPORT_VERSION } from './nxExportJournal'
import type { NxToolKind } from './nxCamFile'
import { toolFromName } from './nxCamFile'

const text = (max: number) => z.preprocess(v => (v == null ? null : String(v).trim().slice(0, max) || null), z.string().nullable())
/** A number, or null for anything else (NX answers some values with strings, NaN or nothing) */
const num = z.preprocess(v => {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}, z.number().nullable())
const positive = z.preprocess(v => {
  const n = v == null || v === '' ? null : Number(v)
  return n != null && Number.isFinite(n) && n > 0 ? n : null
}, z.number().nullable())

const KINDS = ['mill', 'ball', 'face', 'drill', 'spot', 'tap', 'chamfer'] as const
const kindOf = z.preprocess(v => (typeof v === 'string' && (KINDS as readonly string[]).includes(v) ? v : null), z.enum(KINDS).nullable())

const toolZ = z.object({
  name: text(255),
  kind: kindOf,
  diameterMm: positive,
  cornerRadiusMm: positive,
  lengthMm: positive,
  fluteLengthMm: positive,
  flutes: positive,
  number: positive,
  description: text(255),
}).passthrough()

const operationZ = z.object({
  name: text(255),
  type: text(100),
  tool: text(255),
  program: text(255),
  method: text(100),
  /** Minutes NX gives for the generated toolpath; null when the operation has no toolpath */
  toolpathMin: positive,
  feedMmMin: positive,
  spindleRpm: positive,
  depthOfCutMm: positive,
}).passthrough()

const setupZ = z.object({
  name: text(255),
  workpiece: text(255),
  operations: z.array(z.unknown()).default([]),
}).passthrough()

const fileZ = z.object({
  format: z.literal('spindleiq-nx-cam'),
  version: z.number().int().min(1).max(NX_EXPORT_VERSION),
  partName: text(255),
  nxVersion: text(100),
  setups: z.array(z.unknown()).default([]),
  tools: z.array(z.unknown()).default([]),
  programs: z.array(z.unknown()).default([]),
  problems: z.array(z.unknown()).default([]),
}).passthrough()

export interface NxExportTool {
  name: string
  kind: NxToolKind
  diameterMm: number | null
  cornerRadiusMm: number | null
  lengthMm: number | null
  flutes: number | null
  number: number | null
  /** Where the size came from: NX's own tool data, or only the tool's name */
  sizeFrom: 'NX' | 'NAME' | 'NONE'
}
export interface NxExportOperation {
  name: string
  type: string | null
  tool: string | null
  program: string | null
  toolpathMin: number | null
  feedMmMin: number | null
  spindleRpm: number | null
  depthOfCutMm: number | null
}
export interface NxExportSetup { name: string; operations: NxExportOperation[] }
export interface NxExport {
  partName: string | null
  nxVersion: string | null
  setups: NxExportSetup[]
  tools: NxExportTool[]
  /** Programs with the operations they hold, in NX's order */
  programs: { name: string; members: string[] }[]
  /** What the journal could not read, in NX's words */
  problems: string[]
}

/** Parses the text of an NX export file. Throws an Error with plain words when it is not one. */
export function parseNxExport(raw: string): NxExport {
  let json: unknown
  try { json = JSON.parse(raw.replace(/^\uFEFF/, '')) } catch { throw new Error('This file is not an NX export. Make it with the SpindleIQ journal in NX (Import from NX shows how) and upload the .json it writes.') }
  const head = fileZ.safeParse(json)
  if (!head.success) {
    const format = (json as { format?: unknown } | null)?.format
    if (format !== 'spindleiq-nx-cam') throw new Error('This file is not an NX export. Make it with the SpindleIQ journal in NX and upload the .json it writes.')
    throw new Error('This NX export was made by a newer journal than this MES understands. Download the journal again from Import from NX and re-run it.')
  }
  const d = head.data

  const tools: NxExportTool[] = []
  const seen = new Set<string>()
  for (const t of d.tools) {
    const p = toolZ.safeParse(t)
    if (!p.success || !p.data.name || seen.has(p.data.name)) continue
    seen.add(p.data.name)
    const fromName = toolFromName(p.data.name)
    const diameterMm = p.data.diameterMm ?? fromName.diameterMm
    tools.push({
      name: p.data.name,
      kind: p.data.kind ?? fromName.kind,
      diameterMm,
      cornerRadiusMm: p.data.cornerRadiusMm ?? (p.data.diameterMm ? null : fromName.cornerRadiusMm),
      lengthMm: p.data.lengthMm,
      flutes: p.data.flutes ? Math.round(p.data.flutes) : null,
      number: p.data.number ? Math.round(p.data.number) : null,
      sizeFrom: p.data.diameterMm ? 'NX' : diameterMm ? 'NAME' : 'NONE',
    })
  }

  const setups: NxExportSetup[] = []
  for (const s of d.setups) {
    const sp = setupZ.safeParse(s)
    if (!sp.success) continue
    const operations: NxExportOperation[] = []
    for (const o of sp.data.operations) {
      const op = operationZ.safeParse(o)
      if (!op.success || !op.data.name) continue
      operations.push({
        name: op.data.name, type: op.data.type, tool: op.data.tool, program: op.data.program,
        toolpathMin: op.data.toolpathMin, feedMmMin: op.data.feedMmMin, spindleRpm: op.data.spindleRpm, depthOfCutMm: op.data.depthOfCutMm,
      })
    }
    if (operations.length) setups.push({ name: sp.data.name ?? sp.data.workpiece ?? `Setup ${setups.length + 1}`, operations })
  }

  const programs = d.programs.flatMap(p => {
    const o = p as { name?: unknown; members?: unknown }
    const name = typeof o?.name === 'string' ? o.name.trim() : ''
    const members = Array.isArray(o?.members) ? o.members.filter((m): m is string => typeof m === 'string') : []
    return name ? [{ name: name.slice(0, 255), members }] : []
  })

  // A tool an operation names but the export did not list (an old NX that lists none): kept, sized from its name
  for (const s of setups) for (const op of s.operations) {
    if (!op.tool || seen.has(op.tool)) continue
    seen.add(op.tool)
    const fromName = toolFromName(op.tool)
    tools.push({ name: op.tool, kind: fromName.kind, diameterMm: fromName.diameterMm, cornerRadiusMm: fromName.cornerRadiusMm, lengthMm: null, flutes: null, number: null, sizeFrom: fromName.diameterMm ? 'NAME' : 'NONE' })
  }

  return {
    partName: d.partName,
    nxVersion: d.nxVersion,
    setups,
    tools,
    programs,
    problems: d.problems.filter((p): p is string => typeof p === 'string').slice(0, 50),
  }
}
