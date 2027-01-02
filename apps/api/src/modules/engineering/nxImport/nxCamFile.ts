// What an NX part file (.prt) itself says about its CAM work: the tools and the NC program groups, and — through
// nxParams.ts — the tool lengths and each operation's spindle speed, feed and machining time.
//
// NX keeps its CAM tree in its own object store inside the .prt. Every CAM object is a record that starts with a class
// header and carries its name; the record kind follows from what comes next ("Tool … Legend …" for a tool, the
// program-group class for an NC program). Tool sizes are taken from the tool names (MILL-10R2 → Ø10, corner radius 2)
// and marked as such; the numbers live in separate tables that nxParams.ts reads.
//
// Checked on one real part (NX 12.0.1.7, 28 tools, 10 programs). Read-only: nothing here touches the database.
import zlib from 'zlib'
import { readNxFileParams, type NxOperationParams, type NxToolBlock } from './nxParams'

export type NxToolKind = 'mill' | 'ball' | 'face' | 'drill' | 'spot' | 'tap' | 'chamfer'

export interface NxFileTool {
  name: string
  kind: NxToolKind
  /** From the name; null when the name has no size */
  diameterMm: number | null
  cornerRadiusMm: number | null
  /** Tool length and flute length as the NX tool stores them (nxParams.ts); null when the file has none for this tool */
  lengthMm?: number | null
  fluteLengthMm?: number | null
  /** Where the size comes from: the name, or the name and the tool's stored values agree on the diameter */
  sizeFrom?: 'NAME' | 'FILE'
  /** The stored length and flute length are NX's defaults for a new tool (never set): they are not returned as lengths */
  lengthIsDefault?: boolean
}

export interface NxFileProgram {
  /** As NX names the group: N001_16.MPF */
  name: string
  /** The number in front: N001 → 1 (null when there is none) */
  number: number | null
}

export interface NxFileReading {
  /** NX releases that saved the part, newest last: ["NX 8.5.0.23", "NX 12.0.1.7"] */
  nxVersions: string[]
  tools: NxFileTool[]
  programs: NxFileProgram[]
  /** NX CAM nodes in the file (operations, groups): shown so a programmer can tell the file holds a CAM tree */
  camNodes: number
  /** Distinct operations with their spindle speed, cutting speed, feed and machining time (nxParams.ts) */
  operations: NxOperationParams[]
  /** Operation records in the file, copies included */
  operationRecords: number
  /** Machining minutes of the copies that were counted once */
  copiesMin: number
  /** Names that look like the shop's numbered operations ("35_6EM_", "8_8EM_"), each once, in number order */
  operationNames: string[]
}

/** A name a programmer gave an operation by the shop's habit: number, then what it does ("9_3EM_RF", "38-TAP") */
export const isOperationName = (name: string) => /^\d{1,3}[_-][A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) && !/solid/i.test(name)

/**
 * The tool an operation's name points at: "35_6EM_" → the one tool whose name has 6EM as a separate word (MILL-6EM, not
 * MILL-16EM). Only when exactly one tool fits; null otherwise. It is an inference from names, so the plan marks it.
 */
export function toolFromOperationName(opName: string, toolNames: string[]): string | null {
  const word = opName.replace(/^\d+[_-]/, '').split(/[_-]/)[0].toUpperCase()
  if (word.length < 2 || /^(RF|FIN|MT\d?|NOT)$/.test(word)) return null
  const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(^|[^0-9A-Z.])${esc}($|[^0-9A-Z])`)
  const hits = toolNames.filter(t => re.test(t.toUpperCase()))
  return hits.length === 1 ? hits[0] : null
}

// Record header: … a7 01 66 80 <x> 03 <length> <name> 00. The length is the name plus two (the closing zero and one more).
// <x> is a reference NX writes per file (af in one part, 85 in another): any value is taken.
const NAME_HEADER = Buffer.from([0xa7, 0x01, 0x66, 0x80])
const HEADER_LEN = 6 // a7 01 66 80 <x> 03
const isNameHeader = (buf: Buffer, at: number) => buf[at + 4] !== undefined && buf[at + 5] === 0x03
// What follows the name of an NC program group (the class code NX gives program groups)
const PROGRAM_CLASS = Buffer.from([0x00, 0x02, 0x7a, 0x80, 0xa0])
const RECORD_START = Buffer.from([0x06, 0x00, 0xf0, 0x05])
const TOOL_WORD = Buffer.from('Tool\0')
const LEGEND_WORD = Buffer.from('Legend\0')
const NCM_TAIL = Buffer.from([0x03, 0x05, 0x4e, 0x43, 0x4d, 0x00]) // 03, length 5, "NCM", 0 — after a7 01 66 80 <x>
const PROGRAM_EXT = /\.(mpf|spf|nc|tap|ptp|h|i|min|cnc|eia|iso|ngc)$/i
// Names NX gives its own roots and templates: not the shop's tools or programs
const ROOT_NAMES = new Set(['NC_PROGRAM', 'PROGRAM', 'GEOMETRY', 'GENERIC_MACHINE', 'METHOD', 'NONE', 'CLIPBOARD', 'HSS', 'NCM',
  'SYS_CL_TIP', 'SYS_CL_SHOULDER', 'SYS_OD_SHOULDER', 'SYS_OD_TIP', 'SYS_OD_CHAMFER', 'OPERATOR_MESSAGE'])

const MAX_STREAMS = 400
const MAX_STREAM_BYTES = 128 * 1024 * 1024

const isZlib = (b: Buffer, i: number) => b[i] === 0x78 && (b[i + 1] === 0x01 || b[i + 1] === 0x5e || b[i + 1] === 0x9c || b[i + 1] === 0xda)

/** The file and each zlib stream inside it: the CAM store is plain in some NX saves and compressed in others */
function* regionsOf(buf: Buffer): Generator<Buffer> {
  yield buf
  let opened = 0
  for (let i = 0; i < buf.length - 2 && opened < MAX_STREAMS; i++) {
    if (!isZlib(buf, i)) continue
    opened++
    try {
      const out = zlib.inflateSync(buf.subarray(i), { maxOutputLength: MAX_STREAM_BYTES, finishFlush: zlib.constants.Z_SYNC_FLUSH })
      if (out.length > 200 && out.indexOf(NAME_HEADER) >= 0) yield out
    } catch { /* not a stream */ }
  }
}

/** Tool kind, size and corner radius that the name states ("MILL-10R2", "BALL_8", "CARBIDE-DRILL-3.7", "CHAMFER_16") */
export function toolFromName(name: string): Pick<NxFileTool, 'kind' | 'diameterMm' | 'cornerRadiusMm'> {
  const n = name.toUpperCase()
  const kind: NxToolKind = /CENTER|CENTRE|SPOT/.test(n) ? 'spot'
    : /DRILL|DRL/.test(n) ? 'drill'
      : /\bTAP\b|TAP[-_ ]?M\d|^TAP/.test(n) ? 'tap'
        : /CHAMFER|CHFR|CSINK/.test(n) ? 'chamfer'
          : /BALL/.test(n) ? 'ball'
            : /FACE|SHELL/.test(n) ? 'face' : 'mill'
  const size = /(\d+(?:\.\d+)?|\.\d+)/.exec(n)
  const diameter = size ? Number(size[1]) : null
  const diameterMm = diameter != null && diameter > 0 && diameter < 500 ? diameter : null
  // "10R2", "16R.8", "9.99R2": the radius is the number after the R that follows the diameter
  const radius = size ? /^\s*R\s*(\d+(?:\.\d+)?|\.\d+)/.exec(n.slice((size.index ?? 0) + size[1].length)) : null
  let cornerRadiusMm = radius ? Number(radius[1]) : null
  if (kind === 'ball' && diameterMm) cornerRadiusMm = diameterMm / 2
  if (cornerRadiusMm != null && (!(cornerRadiusMm > 0) || (diameterMm != null && cornerRadiusMm > diameterMm / 2 + 1e-9))) cornerRadiusMm = null
  return { kind, diameterMm, cornerRadiusMm }
}

/** The number in front of a program name: N013_16-SPECIAL-CUTTER.MPF → 13 */
const programNumber = (name: string) => {
  const m = /^[A-Za-z]*0*(\d+)/.exec(name)
  return m ? Number(m[1]) : null
}

const hasAt = (buf: Buffer, at: number, what: Buffer) => buf.length >= at + what.length && buf.compare(what, 0, what.length, at, at + what.length) === 0

function scan(buf: Buffer, tools: Map<string, NxFileTool>, programs: Map<string, NxFileProgram>, opNames: Set<string>) {
  for (let at = buf.indexOf(NAME_HEADER); at >= 0; at = buf.indexOf(NAME_HEADER, at + NAME_HEADER.length)) {
    if (!isNameHeader(buf, at)) continue
    const lenAt = at + HEADER_LEN
    const length = buf[lenAt]
    if (!length || length < 2 || length > 80) continue
    const nameEnd = lenAt + length - 1
    if (buf[nameEnd] !== 0) continue
    const raw = buf.subarray(lenAt + 1, nameEnd)
    if (raw.some(c => c < 0x20 || c > 0x7e)) continue
    const name = raw.toString('latin1').trim()
    if (!name || ROOT_NAMES.has(name.toUpperCase())) continue

    // A tool record names itself, then lists its dialog pages: "Tool", "Legend", "Dimensions" …
    // … but only this record's own bytes: the next record starts at the object marker and may be a tool
    const window = buf.subarray(nameEnd, nameEnd + 160)
    const nextRecord = window.indexOf(RECORD_START)
    const after = nextRecord >= 0 ? window.subarray(0, nextRecord) : window
    const toolAt = after.indexOf(TOOL_WORD)
    if (toolAt >= 0 && toolAt < 40 && after.indexOf(LEGEND_WORD, toolAt) > 0) {
      if (!tools.has(name)) tools.set(name, { name, ...toolFromName(name) })
      continue
    }
    if (hasAt(buf, nameEnd, PROGRAM_CLASS) || PROGRAM_EXT.test(name)) {
      if (!programs.has(name)) programs.set(name, { name, number: programNumber(name) })
      continue
    }
    if (isOperationName(name)) opNames.add(name)
  }
}

const same = (a: number, b: number) => Math.abs(a - b) < 0.005
const agreed = (values: (number | null)[]): number | null => {
  const known = values.filter((v): v is number => v != null)
  return known.length && known.every(v => same(v, known[0])) ? known[0] : null
}

/**
 * The tool's stored length and flute length. A tool's record holds no numbers of its own: the values sit in a table of
 * blocks, one per tool, whose diameter is the tool's. The block belongs to the tool whose name gives the same diameter
 * and corner radius (none when the name has none). When several blocks fit (two tools of Ø3.8) the value is used only
 * if they all agree — a guess between different values is never made.
 */
export function withStoredSizes(tools: NxFileTool[], blocks: NxToolBlock[]): NxFileTool[] {
  return tools.map(t => {
    if (t.diameterMm == null) return t
    // A name without a radius is a square tool: a block with a corner radius is another tool's
    const radiusFits = (b: NxToolBlock) => (t.cornerRadiusMm == null ? !b.cornerRadiusMm : b.cornerRadiusMm == null || same(b.cornerRadiusMm, t.cornerRadiusMm))
    const fit = blocks.filter(b => same(b.diameterMm, t.diameterMm!) && radiusFits(b))
    if (!fit.length) return t
    const lengthMm = agreed(fit.map(b => b.lengthMm))
    const fluteLengthMm = agreed(fit.map(b => b.fluteLengthMm))
    // A new NX tool starts with length 75 / flute 50 (mills) or 50 / 35 (drills): both still at that pair = never measured
    const lengthIsDefault = (lengthMm === 75 && fluteLengthMm === 50) || (lengthMm === 50 && fluteLengthMm === 35)
    return { ...t, lengthMm: lengthIsDefault ? null : lengthMm, fluteLengthMm: lengthIsDefault ? null : fluteLengthMm, sizeFrom: 'FILE' as const, lengthIsDefault }
  })
}

/** Tools, NC programs and NX versions named in an NX part file. Returns empty lists when the file holds no CAM tree. */
export function readNxCamFile(buf: Buffer): NxFileReading {
  const tools = new Map<string, NxFileTool>()
  const programs = new Map<string, NxFileProgram>()
  const opNames = new Set<string>()
  let camNodes = 0
  for (const region of regionsOf(buf)) {
    scan(region, tools, programs, opNames)
    for (let at = region.indexOf(NAME_HEADER); at >= 0; at = region.indexOf(NAME_HEADER, at + NAME_HEADER.length)) {
      if (hasAt(region, at + 5, NCM_TAIL)) camNodes++
    }
  }
  const text = buf.toString('latin1')
  const versions = [...new Set([...text.matchAll(/NX (\d+\.\d+\.\d+\.\d+)/g)].map(m => `NX ${m[1]}`))]
  // Oldest release first by number, so the last one is the release that saved the file most recently
  versions.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const stored = readNxFileParams(buf)
  return {
    nxVersions: versions.slice(-4),
    tools: withStoredSizes([...tools.values()], stored.toolBlocks),
    operations: stored.operations,
    operationRecords: stored.operationRecords,
    copiesMin: stored.copiesMin,
    programs: [...programs.values()].sort((a, b) => (a.number ?? 1e9) - (b.number ?? 1e9) || a.name.localeCompare(b.name)),
    camNodes,
    operationNames: [...opNames].sort((a, b) => Number(/^\d+/.exec(a)![0]) - Number(/^\d+/.exec(b)![0]) || a.localeCompare(b)),
  }
}
