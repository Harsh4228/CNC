// CAM tool library: pure logic (no database). Given a tool of the library and the material group of the part it
// suggests the spindle speed and feed, and lists what to check before the tool goes into a program.
import { z } from 'zod'

export const TOOL_KINDS = ['END_MILL', 'DRILL', 'TAP', 'REAMER', 'CHAMFER_MILL', 'FACE_MILL', 'TURN_INSERT', 'GROOVE', 'THREAD', 'T_SLOT_CUTTER', 'DOVETAIL_CUTTER'] as const
export type ToolKind = (typeof TOOL_KINDS)[number]

/** ISO material groups: steel, stainless, cast iron, non-ferrous, super alloys, hardened steel */
export const MATERIAL_GROUPS = ['P', 'M', 'K', 'N', 'S', 'H'] as const
export type MaterialGroup = (typeof MATERIAL_GROUPS)[number]
export const MATERIAL_GROUP_LABEL: Record<MaterialGroup, string> = {
  P: 'Steel', M: 'Stainless steel', K: 'Cast iron', N: 'Aluminium and brass', S: 'Heat-resistant alloys', H: 'Hardened steel',
}

export const cuttingRowSchema = z.object({
  group: z.enum(MATERIAL_GROUPS),
  vcMPerMin: z.number().positive().max(3000),
  feedPerToothMm: z.number().positive().max(5).optional(),
  feedPerRevMm: z.number().positive().max(10).optional(),
})
export type CuttingRow = z.infer<typeof cuttingRowSchema>

export interface LibraryTool {
  kind: ToolKind
  diameterMm: number | null
  flutes: number | null
  cornerRadiusMm: number | null
  tipDiameterMm: number | null
  stickOutMm: number | null
  holder: { name: string; gaugeLengthMm: number | null; diameterMm: number | null; maxRpm: number | null } | null
  cuttingData: CuttingRow[]
  /** The machine's own spindle limit, when known */
  machineMaxRpm?: number | null
}

export interface Job {
  materialGroup: MaterialGroup
  /** Deepest cut the tool must reach below its holder face (hole depth, pocket depth), mm */
  deepestCutMm?: number
  /** Hole diameter, or the narrowest pocket width / corner for a mill, mm */
  featureMm?: number
  /** What the feature is: a hole is made by the tool's diameter, a pocket must be wider than the tool */
  featureKind?: 'HOLE' | 'POCKET'
}

export interface Check { ok: boolean; level: 'ok' | 'warn' | 'error'; text: string }
export interface Suggestion {
  rpm: number | null
  /** mm per minute for rotating tools */
  feedMmPerMin: number | null
  /** mm per revolution (drills, taps, turning) */
  feedPerRevMm: number | null
  vcMPerMin: number | null
  rpmLimited: boolean
  checks: Check[]
}

const round = (v: number, d = 0) => { const f = 10 ** d; return Math.round(v * f) / f }
export const rpmFor = (vcMPerMin: number, diameterMm: number) => (vcMPerMin * 1000) / (Math.PI * diameterMm)

/** Turning tools turn the part: their speed comes from the part's diameter, not the tool's. */
export const isTurning = (k: ToolKind) => k === 'TURN_INSERT' || k === 'GROOVE' || k === 'THREAD'

export function suggest(tool: LibraryTool, job: Job, partDiameterMm?: number): Suggestion {
  const checks: Check[] = []
  const row = tool.cuttingData.find(r => r.group === job.materialGroup)
  const label = MATERIAL_GROUP_LABEL[job.materialGroup]
  const dia = isTurning(tool.kind) ? (partDiameterMm ?? null) : tool.diameterMm
  let rpm: number | null = null, feedMm: number | null = null, feedRev: number | null = null, limited = false

  if (!row) {
    checks.push({ ok: false, level: 'warn', text: `No cutting data saved for ${label.toLowerCase()} on this tool. Add it in the tool library, or type the speed and feed yourself.` })
  } else if (!dia || dia <= 0) {
    checks.push({ ok: false, level: 'warn', text: isTurning(tool.kind) ? 'Give the part diameter to work out the spindle speed.' : 'This tool has no diameter saved, so the speed cannot be worked out.' })
  } else {
    rpm = round(rpmFor(row.vcMPerMin, dia))
    const limits = [tool.holder?.maxRpm, tool.machineMaxRpm].filter((v): v is number => typeof v === 'number' && v > 0)
    const cap = limits.length ? Math.min(...limits) : null
    if (cap !== null && !isTurning(tool.kind) && rpm > cap) {
      checks.push({ ok: false, level: 'warn', text: `${label} data asks for ${rpm} rpm but the holder or machine allows ${cap} rpm. The speed was lowered to ${cap}.` })
      rpm = cap; limited = true
    } else if (cap !== null && !isTurning(tool.kind)) {
      checks.push({ ok: true, level: 'ok', text: `Speed ${rpm} rpm is within the limit of ${cap} rpm.` })
    }
    const vc = (rpm * Math.PI * dia) / 1000
    if (row.feedPerRevMm) feedRev = row.feedPerRevMm
    if (row.feedPerToothMm && tool.flutes && tool.flutes > 0) { feedMm = round(row.feedPerToothMm * tool.flutes * rpm, 1); feedRev = round(row.feedPerToothMm * tool.flutes, 3) }
    else if (feedRev) feedMm = round(feedRev * rpm, 1)
    if (!feedMm && !feedRev) checks.push({ ok: false, level: 'warn', text: 'The cutting data has no feed. Add feed per tooth (cutters) or per revolution (drills, taps, turning).' })
    return finish(tool, job, checks, { rpm, feedMmPerMin: feedMm, feedPerRevMm: feedRev, vcMPerMin: round(vc, 1), rpmLimited: limited })
  }
  return finish(tool, job, checks, { rpm, feedMmPerMin: feedMm, feedPerRevMm: feedRev, vcMPerMin: row?.vcMPerMin ?? null, rpmLimited: limited })
}

function finish(tool: LibraryTool, job: Job, checks: Check[], s: Omit<Suggestion, 'checks'>): Suggestion {
  // Reach: the tool must stick out of the holder further than the deepest cut, with a little clearance for the holder face
  if (job.deepestCutMm !== undefined) {
    if (tool.stickOutMm == null) {
      checks.push({ ok: false, level: 'warn', text: 'The length out of the holder is not saved, so the reach cannot be checked.' })
    } else if (tool.stickOutMm < job.deepestCutMm) {
      checks.push({ ok: false, level: 'error', text: `The tool sticks out ${tool.stickOutMm} mm but the deepest cut is ${job.deepestCutMm} mm. The holder would hit the part. Pull the tool out further or pick a longer tool.` })
    } else if (tool.stickOutMm < job.deepestCutMm + 2) {
      checks.push({ ok: false, level: 'warn', text: `Only ${round(tool.stickOutMm - job.deepestCutMm, 1)} mm to spare between the deepest cut and the holder. Leave at least 2 mm.` })
    } else {
      checks.push({ ok: true, level: 'ok', text: `Reach is fine: ${tool.stickOutMm} mm out, deepest cut ${job.deepestCutMm} mm.` })
    }
  }
  // Size against the feature
  if (job.featureMm !== undefined && tool.diameterMm && !isTurning(tool.kind)) {
    if (job.featureKind === 'HOLE') {
      const diff = Math.abs(tool.diameterMm - job.featureMm)
      if (diff > 0.05 && tool.kind !== 'END_MILL') {
        checks.push({ ok: false, level: 'warn', text: `The hole is ${job.featureMm} mm but this tool is ${tool.diameterMm} mm. A drill, tap or reamer should match the hole.` })
      } else if (tool.kind === 'END_MILL' && tool.diameterMm >= job.featureMm) {
        checks.push({ ok: false, level: 'error', text: `This ${tool.diameterMm} mm cutter is not smaller than the ${job.featureMm} mm hole, so it cannot circle inside it. Use a smaller cutter.` })
      } else checks.push({ ok: true, level: 'ok', text: `Tool size ${tool.diameterMm} mm suits the ${job.featureMm} mm hole.` })
    } else if (job.featureKind === 'POCKET') {
      if (tool.diameterMm > job.featureMm) {
        checks.push({ ok: false, level: 'error', text: `The cutter is ${tool.diameterMm} mm but the pocket is only ${job.featureMm} mm wide. It will not fit. Use a smaller cutter.` })
      } else if (tool.cornerRadiusMm && tool.cornerRadiusMm > job.featureMm / 2) {
        checks.push({ ok: false, level: 'warn', text: 'The tool corner radius is larger than half the pocket width.' })
      } else checks.push({ ok: true, level: 'ok', text: `Cutter ${tool.diameterMm} mm fits the ${job.featureMm} mm pocket.` })
    }
  }
  if (tool.holder?.diameterMm && tool.diameterMm && tool.holder.diameterMm < tool.diameterMm && !isTurning(tool.kind)) {
    checks.push({ ok: false, level: 'warn', text: 'The holder is thinner than the tool. Check the holder and tool sizes.' })
  }
  return { ...s, checks }
}

/** Worst result of a check list, for a badge */
export const worst = (checks: Check[]): 'ok' | 'warn' | 'error' =>
  checks.some(c => c.level === 'error') ? 'error' : checks.some(c => c.level === 'warn') ? 'warn' : 'ok'

/** Library kinds that make a CAM hole or pocket operation, for the By-hand picker */
export const KINDS_FOR: Record<string, ToolKind[]> = {
  drill: ['DRILL'], tap: ['TAP'], ream: ['REAMER'], mill: ['END_MILL', 'FACE_MILL'], chamfer: ['CHAMFER_MILL'],
  tslot: ['T_SLOT_CUTTER'], dovetail: ['DOVETAIL_CUTTER'], turn: ['TURN_INSERT'], groove: ['GROOVE'], thread: ['THREAD'],
}
