// From what NX says (the export file, and/or the names in the .prt) to proposed routing steps: one step per NX setup,
// its tools in the order they first cut, the cycle time from NX's own machining times plus the tool changes, and a setup
// time from the shop's recorded setups. Pure: the shop's data comes in as arguments (nxImport.service.ts loads it).
//
// Nothing is invented. A time NX did not give stays empty and the notes say so; a tool size that came only from the
// tool's name is marked. The engineer reviews every step before it is saved.
import type { NxFileReading } from './nxCamFile'
import { toolFromName, toolFromOperationName } from './nxCamFile'
import type { NxOperationParams } from './nxParams'
import type { NxExport, NxExportOperation, NxExportTool } from './nxExport'
import { HANDLING_MIN, setupMinutes } from '../../cam/routeShop'

export type NxToolType = 'END_MILL' | 'FACE_MILL' | 'BALL_NOSE' | 'DRILL' | 'CENTER_DRILL' | 'TAP' | 'CHAMFER_MILL'

export interface NxStepTool {
  /** The tool as NX names it */
  name: string
  toolType: NxToolType
  diameterMm: number | null
  cornerRadiusMm: number | null
  lengthMm: number | null
  /** NX's tool number (the pocket) when the export has it */
  number: number | null
  sizeFrom: 'NX' | 'NAME' | 'NONE'
  /** m/min and mm per revolution worked out from the operation's spindle speed and feed */
  cuttingSpeedMmin: number | null
  feedMmRev: number | null
}

/** What the operation does, in NX's numbers: "2200 rpm · 400 mm/min · ap 3 mm · path 1476 mm" (only what NX gave) */
export interface NxStepOperation { name: string; type: string | null; tool: string | null; program: string | null; toolpathMin: number | null; detail?: string | null }

/** How the operations are cut into steps: by NX setup (the MCS group) or by NC program */
export type NxGrouping = 'setup' | 'program'

export interface NxStep {
  /** The NX setup it was made from */
  nxSetup: string
  sequence: number
  operationName: string
  machineType: string | null
  setupTimeMin: number | null
  setupTimeFrom: 'RECORDED' | 'ALLOWANCE'
  /** Minutes per piece: NX's machining times + tool changes; null when NX gave no time at all */
  cycleTimeMin: number | null
  loadUnloadTimeMin: number | null
  cuttingMin: number | null
  toolChangeMin: number
  /** NX machining times for this many of this step's operations */
  timedOperations: number
  operations: NxStepOperation[]
  programs: string[]
  tools: NxStepTool[]
  workInstructions: string
}

export interface NxProposal {
  source: 'EXPORT' | 'PART_FILE'
  partName: string | null
  nxVersion: string | null
  steps: NxStep[]
  notes: string[]
  /** Only for an NX export: how the steps were cut, and what the other choice would give */
  grouping?: { used: NxGrouping; options: { value: NxGrouping; steps: number }[] }
}

export interface PlanShop {
  /** The machine type the steps are planned on (null = the engineer picks it) */
  machineType: string | null
  toolChangeSec: number
  /** Recorded setup minutes of that machine type, newest first */
  recordedSetups: number[]
}

export const DEFAULT_TOOL_CHANGE_SEC = 6
const round2 = (n: number) => Math.round(n * 100) / 100
const OPERATION_NAME = 'CNC milling'

const toolTypeOf = (t: { kind: string; diameterMm: number | null; name: string }): NxToolType => {
  switch (t.kind) {
    case 'drill': return 'DRILL'
    case 'spot': return 'CENTER_DRILL'
    case 'tap': return 'TAP'
    case 'chamfer': return 'CHAMFER_MILL'
    case 'ball': return 'BALL_NOSE'
    case 'face': return 'FACE_MILL'
    default: return 'END_MILL'
  }
}

/** Cutting speed in m/min from spindle speed (rpm) and tool diameter (mm) */
const surfaceSpeed = (rpm: number | null, dia: number | null) => (rpm && dia ? round2(Math.PI * dia * rpm / 1000) : null)

function stepTool(t: NxExportTool, ops: NxExportOperation[]): NxStepTool {
  // The first operation of this tool that has both a spindle speed and a feed gives its cutting data
  const cut = ops.find(o => o.tool === t.name && o.spindleRpm && (o.feedMmMin || o.feedMmRev))
  return {
    name: t.name,
    toolType: toolTypeOf(t),
    diameterMm: t.diameterMm,
    cornerRadiusMm: t.cornerRadiusMm,
    lengthMm: t.lengthMm,
    number: t.number,
    sizeFrom: t.sizeFrom,
    cuttingSpeedMmin: cut ? (cut.surfaceSpeedMmin ?? surfaceSpeed(cut.spindleRpm, t.diameterMm)) : null,
    feedMmRev: cut ? (cut.feedMmRev ?? (cut.spindleRpm && cut.feedMmMin ? Math.round(cut.feedMmMin / cut.spindleRpm * 10000) / 10000 : null)) : null,
  }
}

const sizeText = (t: NxStepTool) => [t.diameterMm ? `Ø${t.diameterMm}` : null, t.cornerRadiusMm ? `R${t.cornerRadiusMm}` : null, t.lengthMm ? `L${t.lengthMm}` : null].filter(Boolean).join(' ')

/** Tool changes in a run of operations: every time the tool differs from the one before (the first load counts) */
const toolChanges = (ops: { tool: string | null }[]) => {
  let n = 0
  let last: string | null = null
  for (const o of ops) {
    if (o.tool && o.tool !== last) n++
    if (o.tool) last = o.tool
  }
  return n
}

function instructionsFor(part: string | null, setup: string, ops: NxStepOperation[], programs: string[], tools: NxStepTool[]): string {
  const lines = [`Read from NX${part ? ` part ${part}` : ''} — setup ${setup}. Check it against the NX program before approving.`]
  if (programs.length) lines.push(`NC programs: ${programs.join(', ')}`)
  if (tools.length) lines.push('', 'Tools in order of use:', ...tools.map((t, i) => `${i + 1}. ${t.name}${sizeText(t) ? ` (${sizeText(t)}${t.sizeFrom === 'NAME' ? ', size from the tool name' : ''})` : ''}`))
  if (ops.length) {
    lines.push('', 'NX operations in order:')
    ops.forEach((o, i) => lines.push(`${i + 1}. ${o.name}${o.type ? ` [${o.type}]` : ''}${o.tool ? ` — ${o.tool}` : ''}${o.toolpathMin != null ? ` — ${round2(o.toolpathMin)} min` : ''}${o.detail ? ` — ${o.detail}` : ''}`))
  }
  return lines.join('\n').slice(0, 19_000)
}

const detailOf = (o: NxExportOperation) => [
  o.spindleRpm ? `${Math.round(o.spindleRpm)} rpm` : null,
  o.feedMmMin ? `${Math.round(o.feedMmMin)} mm/min` : o.feedMmRev ? `${o.feedMmRev} mm/rev` : null,
  o.depthOfCutMm ? `ap ${round2(o.depthOfCutMm)} mm` : null,
  o.pathLengthMm ? `path ${Math.round(o.pathLengthMm)} mm` : null,
].filter(Boolean).join(' · ') || null

interface Group { name: string; operations: NxExportOperation[] }

/**
 * The operations cut into groups. By setup: NX's setups (the journal's MCS groups). By program: one group per NC program,
 * in NX's program order — for parts whose operations all sit in one MCS but whose programs are the shop's real setups.
 * Inside a group the operations follow NX's program order, which is the order the machine runs them.
 */
function groupsOf(data: NxExport, by: NxGrouping): Group[] {
  const rank = new Map<string, number>()
  data.programs.forEach(p => p.members.forEach(m => { if (!rank.has(m)) rank.set(m, rank.size) }))
  const inRunOrder = (ops: NxExportOperation[]) => (ops.every(o => rank.has(o.name)) ? [...ops].sort((a, b) => rank.get(a.name)! - rank.get(b.name)!) : ops)
  if (by === 'setup') return data.setups.map(s => ({ name: s.name, operations: inRunOrder(s.operations) }))
  const byProgram = new Map<string, NxExportOperation[]>()
  for (const s of data.setups) for (const o of s.operations) {
    const key = o.program ?? 'No NC program'
    byProgram.set(key, [...(byProgram.get(key) ?? []), o])
  }
  const order = new Map(data.programs.map((p, i) => [p.name, i] as const))
  return [...byProgram.entries()]
    .sort((a, b) => (order.get(a[0]) ?? 1e6) - (order.get(b[0]) ?? 1e6))
    .map(([name, operations]) => ({ name, operations: inRunOrder(operations) }))
}

/**
 * One routing step per NX setup, or per NC program (the engineer's choice). Left to itself it takes NX's setups: a shop's
 * setup often runs several programs, so programs are only offered, with a note when NX has a single setup.
 */
export function planFromExport(data: NxExport, shop: PlanShop, groupBy?: NxGrouping): NxProposal {
  const notes: string[] = []
  const toolByName = new Map(data.tools.map(t => [t.name, t] as const))
  const handling = HANDLING_MIN.VMC
  const bySetup = groupsOf(data, 'setup')
  const byProgram = groupsOf(data, 'program')
  const used: NxGrouping = groupBy ?? 'setup'
  if (used === 'setup' && bySetup.length < 2 && byProgram.length >= 2) notes.push(`All the operations sit in one NX setup, so this is one step. The file has ${byProgram.length} NC programs: choose "NC program" in Cut into steps by, if each of them is a setup in your shop.`)
  const groups = used === 'program' ? byProgram : bySetup

  const steps: NxStep[] = groups.map((s, i) => {
    const toolsUsed: NxStepTool[] = []
    for (const o of s.operations) {
      if (!o.tool || toolsUsed.some(u => u.name === o.tool)) continue
      const t = toolByName.get(o.tool) ?? { name: o.tool, ...toolFromName(o.tool), lengthMm: null, flutes: null, number: null, sizeFrom: 'NAME' as const, lengthIsDefault: false }
      toolsUsed.push(stepTool(t, s.operations))
    }
    const timed = s.operations.filter(o => o.toolpathMin != null)
    const cuttingMin = timed.length ? round2(timed.reduce((sum, o) => sum + (o.toolpathMin ?? 0), 0)) : null
    const toolChangeMin = round2(toolChanges(s.operations) * shop.toolChangeSec / 60)
    const setup = setupMinutes('VMC', toolsUsed.length, shop.recordedSetups)
    const programs = [...new Set(s.operations.flatMap(o => (o.program ? [o.program] : [])))]
    const ops: NxStepOperation[] = s.operations.map(o => ({ name: o.name, type: o.type, tool: o.tool, program: o.program, toolpathMin: o.toolpathMin, detail: detailOf(o) }))
    return {
      nxSetup: s.name, sequence: i + 1, operationName: OPERATION_NAME, machineType: shop.machineType,
      setupTimeMin: setup.minutes, setupTimeFrom: setup.source,
      cycleTimeMin: cuttingMin == null ? null : round2(cuttingMin + toolChangeMin),
      loadUnloadTimeMin: handling,
      cuttingMin, toolChangeMin, timedOperations: timed.length, operations: ops, programs, tools: toolsUsed,
      workInstructions: instructionsFor(data.partName, s.name, ops, programs, toolsUsed),
    }
  })

  const all = groups.flatMap(g => g.operations)
  const timedCount = all.filter(o => o.toolpathMin != null).length
  if (!steps.length) notes.push('The export has no operations. Make toolpaths in NX, or upload the part file to get the tool list only.')
  else if (timedCount === 0) notes.push('NX gave no machining time for any operation (their toolpaths are not generated). Cycle times are left empty: generate the toolpaths in NX and export again, or enter the times by hand.')
  else if (timedCount < all.length) notes.push(`NX gave a machining time for ${timedCount} of ${all.length} operations. The cycle time of a step counts only the timed ones — generate the rest in NX and export again to complete it.`)
  if (all.length && !all.some(o => o.depthOfCutMm)) notes.push('NX gave no depth of cut for any operation (the journal could not read it for these operation types).')
  const named = steps.flatMap(s => s.tools).filter(t => t.sizeFrom === 'NAME').length
  if (named) notes.push(`${named} tool size${named === 1 ? ' is' : 's are'} read from the tool name (NX gave no dimension). Check them against the tool crib.`)
  const unmeasured = data.tools.filter(t => t.lengthIsDefault).length
  if (unmeasured) notes.push(`${unmeasured} tool${unmeasured === 1 ? ' has' : 's have'} NX's default length (75/50 or 50/35 mm): the tool was never measured in NX, so no length is taken. Enter it from the tool crib.`)
  if (steps.some(s => s.setupTimeFrom === 'ALLOWANCE')) notes.push('Setup times are the standard allowance (fewer than 5 recorded setups on this machine type). Adjust them to your shop.')
  if (!shop.machineType) notes.push('Pick the machine type for the steps before saving.')
  for (const p of data.problems.slice(0, 5)) notes.push(`NX could not read: ${p}`)
  return {
    source: 'EXPORT', partName: data.partName, nxVersion: data.nxVersion, steps, notes,
    grouping: { used, options: [{ value: 'setup', steps: bySetup.length }, { value: 'program', steps: byProgram.length }] },
  }
}

/**
 * Cutting data of a tool from the part file's operations. The file does not say which operation uses which tool, so an
 * operation is tied to a tool by the diameter its own spindle speed and cutting speed imply (Vc × 1000 ÷ (π × rpm)), and
 * only when exactly one tool in the file has that diameter. The operation with the most machining time speaks for the tool.
 */
function cuttingDataFor(tool: NxStepTool, ops: NxOperationParams[], tools: NxStepTool[]): Pick<NxStepTool, 'cuttingSpeedMmin' | 'feedMmRev'> {
  const dia = tool.diameterMm
  const none = { cuttingSpeedMmin: null, feedMmRev: null }
  if (!dia) return none
  const near = (a: number, b: number) => Math.abs(a - b) <= b * 0.03 + 0.2
  if (tools.filter(t => t.diameterMm != null && near(t.diameterMm, dia)).length !== 1) return none
  const hit = ops.filter(o => o.diameterFromSpeedMm != null && near(o.diameterFromSpeedMm, dia) && o.feedMmMin != null)
    .sort((a, b) => (b.machiningMin ?? 0) - (a.machiningMin ?? 0))[0]
  if (!hit) return none
  return { cuttingSpeedMmin: hit.cuttingSpeedMmin, feedMmRev: Math.round(hit.feedMmMin! / hit.spindleRpm * 10000) / 10000 }
}

/**
 * The .prt alone: its tools (with the lengths the NX tools store), its NC programs, and the operations' machining times.
 * The file does not say which tool cuts in which setup, so one step holds every tool and all operations; the engineer
 * splits it into setups.
 */
export function planFromFile(file: NxFileReading, partName: string | null, shop: PlanShop): NxProposal {
  const notes: string[] = []
  // NX's own default tools (no size, no shop name) are left out; the rest keep the file's order
  const toolsInFile = file.tools.filter(t => t.diameterMm != null || !/^(MILL|CHAMFER_MILL|DRILLING_TOOL|BALL_MILL|FACE_MILL)$/i.test(t.name))
  const tools: NxStepTool[] = toolsInFile.map(t => ({
    name: t.name, toolType: toolTypeOf({ ...t, diameterMm: t.diameterMm }), diameterMm: t.diameterMm, cornerRadiusMm: t.cornerRadiusMm, lengthMm: t.lengthMm ?? null,
    number: null, sizeFrom: t.diameterMm ? (t.sizeFrom === 'FILE' ? 'NX' : 'NAME') : 'NONE', cuttingSpeedMmin: null, feedMmRev: null,
  }))
  for (const t of tools) Object.assign(t, cuttingDataFor(t, file.operations, tools))
  const programs = file.programs.map(p => p.name)
  const setup = setupMinutes('VMC', tools.length, shop.recordedSetups)
  const version = file.nxVersions.length ? file.nxVersions[file.nxVersions.length - 1] : null

  const ops: NxStepOperation[] = file.operations.map((o, i) => ({
    name: `Operation ${i + 1} — ${o.spindleRpm} rpm${o.feedMmMin ? `, ${o.feedMmMin} mm/min` : ''}${o.pathMm ? `, path ${Math.round(o.pathMm)} mm` : ''}`,
    type: null, tool: null, program: null, toolpathMin: o.machiningMin,
  }))
  const timed = file.operations.filter(o => o.machiningMin != null)
  const cuttingMin = timed.length ? round2(timed.reduce((sum, o) => sum + (o.machiningMin ?? 0), 0)) : null
  // Every listed tool is loaded once: an upper bound, as the file does not say which tools cut
  const toolChangeMin = round2(tools.length * shop.toolChangeSec / 60)

  // The operations the programmer numbered and named: listed with the tool their name points at (an inference, marked)
  const named = file.operationNames ?? []
  const namedLines = named.map(n => {
    const t = toolFromOperationName(n, tools.map(x => x.name))
    return `${n}${t ? ` — tool ${t} (from the name)` : ''}`
  })
  const steps: NxStep[] = tools.length || programs.length || ops.length ? [{
    nxSetup: 'All tools in the part file', sequence: 1, operationName: OPERATION_NAME, machineType: shop.machineType,
    setupTimeMin: setup.minutes, setupTimeFrom: setup.source,
    cycleTimeMin: cuttingMin == null ? null : round2(cuttingMin + toolChangeMin), loadUnloadTimeMin: HANDLING_MIN.VMC,
    cuttingMin, toolChangeMin, timedOperations: timed.length, operations: ops, programs, tools,
    workInstructions: [instructionsFor(partName, 'all tools', ops, programs, tools), namedLines.length ? `\nOperations named in the part file (from the names only — which setup each is in is not in the file):\n${namedLines.join('\n')}` : ''].join('').slice(0, 19_000),
  }] : []
  if (!steps.length) notes.push('This part file holds no CAM tools or programs. If the part has NX CAM work, open it in NX and use the SpindleIQ journal (Import from NX) to export it.')
  else {
    if (file.operations.length) {
      const copies = file.operationRecords - file.operations.length
      notes.push(`The part file holds ${file.operations.length} operations with spindle speed, cutting speed and machining time${copies > 0 ? ` (${copies} copies of the same operations were counted once; if they are real operations the cutting time is ${round2(file.copiesMin)} min higher)` : ''}. The cycle time is NX's machining times added up plus one tool change per listed tool. The file may also keep operations that no NC program uses, so check the total against the programs.`)
      notes.push('The file does not say which setup an operation belongs to, so everything is one step. Split it into your setups; for the exact setups, operations and the tool of each one, run the SpindleIQ journal in NX (it reads any part correctly) and upload its .json.')
      if (named.length) notes.push(`${named.length} numbered operations are named in the file (${named.slice(0, 4).join(', ')}…). They are listed in the work instructions with the tool their name points at; that is read from the names, not from NX.`)
      if (timed.length < file.operations.length) notes.push(`NX has a machining time for ${timed.length} of ${file.operations.length} operations (the rest have no toolpath yet) — the cycle time counts only those.`)
    } else {
      notes.push('The part file lists tools and NC programs only: it holds no machining times (the toolpaths are not generated in it). Generate them in NX, or run the SpindleIQ journal in NX and upload its .json.')
    }
    if (file.camNodes) notes.push(`The file holds ${file.camNodes} NX CAM nodes (operations and groups).`)
  }
  if (tools.some(t => t.sizeFrom === 'NAME')) notes.push('Some tool sizes are read from the tool names only. Check them against the tool crib.')
  const unset = file.tools.filter(t => t.lengthIsDefault).length
  if (unset) notes.push(`${unset} tool${unset === 1 ? ' has' : 's have'} NX's default length (75/50 or 50/35 mm): the tool was never measured in NX, so no length is taken. Enter it from the tool crib.`)
  if (!shop.machineType) notes.push('Pick the machine type for the step before saving.')
  return { source: 'PART_FILE', partName, nxVersion: version, steps, notes }
}
