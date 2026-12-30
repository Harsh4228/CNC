// What an NX part file (.prt) itself says about its CAM work: the tools and the NC program groups.
//
// NX keeps its CAM tree in its own object store inside the .prt. That store is closed, and its numbers (feeds, depths,
// tool lengths, times) are not read here — they come from the NX export file (nxExport.ts) instead. What can be read
// with certainty are the names: every CAM object is a record that starts with a class header and carries its name,
// and the record kind follows from what comes next ("Tool … Legend …" for a tool, the program-group class for an NC
// program). Tool sizes are taken from the tool names (MILL-10R2 → Ø10, corner radius 2) and are marked as such.
//
// Checked on one real part (NX 12.0.1.7, 24 tools, 10 programs). Read-only: nothing here touches the database.
import zlib from 'zlib'

export type NxToolKind = 'mill' | 'ball' | 'face' | 'drill' | 'spot' | 'tap' | 'chamfer'

export interface NxFileTool {
  name: string
  kind: NxToolKind
  /** From the name; null when the name has no size */
  diameterMm: number | null
  cornerRadiusMm: number | null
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
}

// Record header: … a7 01 66 80 af 03 <length> <name> 00. The length is the name plus two (the closing zero and one more).
const NAME_HEADER = Buffer.from([0xa7, 0x01, 0x66, 0x80, 0xaf, 0x03])
// What follows the name of an NC program group (the class code NX gives program groups)
const PROGRAM_CLASS = Buffer.from([0x00, 0x02, 0x7a, 0x80, 0xa0])
const TOOL_WORD = Buffer.from('Tool\0')
const LEGEND_WORD = Buffer.from('Legend\0')
const NCM_NAME = Buffer.from([0xa7, 0x01, 0x66, 0x80, 0xaf, 0x03, 0x05, 0x4e, 0x43, 0x4d, 0x00]) // "NCM"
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

function scan(buf: Buffer, tools: Map<string, NxFileTool>, programs: Map<string, NxFileProgram>) {
  for (let at = buf.indexOf(NAME_HEADER); at >= 0; at = buf.indexOf(NAME_HEADER, at + NAME_HEADER.length)) {
    const lenAt = at + NAME_HEADER.length
    const length = buf[lenAt]
    if (!length || length < 2 || length > 80) continue
    const nameEnd = lenAt + length - 1
    if (buf[nameEnd] !== 0) continue
    const raw = buf.subarray(lenAt + 1, nameEnd)
    if (raw.some(c => c < 0x20 || c > 0x7e)) continue
    const name = raw.toString('latin1').trim()
    if (!name || ROOT_NAMES.has(name.toUpperCase())) continue

    // A tool record names itself, then lists its dialog pages: "Tool", "Legend", "Dimensions" …
    const after = buf.subarray(nameEnd, nameEnd + 160)
    const toolAt = after.indexOf(TOOL_WORD)
    if (toolAt >= 0 && toolAt < 40 && after.indexOf(LEGEND_WORD, toolAt) > 0) {
      if (!tools.has(name)) tools.set(name, { name, ...toolFromName(name) })
      continue
    }
    if (hasAt(buf, nameEnd, PROGRAM_CLASS) || PROGRAM_EXT.test(name)) {
      if (!programs.has(name)) programs.set(name, { name, number: programNumber(name) })
    }
  }
}

/** Tools, NC programs and NX versions named in an NX part file. Returns empty lists when the file holds no CAM tree. */
export function readNxCamFile(buf: Buffer): NxFileReading {
  const tools = new Map<string, NxFileTool>()
  const programs = new Map<string, NxFileProgram>()
  let camNodes = 0
  for (const region of regionsOf(buf)) {
    scan(region, tools, programs)
    for (let at = region.indexOf(NCM_NAME); at >= 0; at = region.indexOf(NCM_NAME, at + NCM_NAME.length)) camNodes++
  }
  const text = buf.toString('latin1')
  const versions = [...new Set([...text.matchAll(/NX (\d+\.\d+\.\d+\.\d+)/g)].map(m => `NX ${m[1]}`))]
  // Oldest release first by number, so the last one is the release that saved the file most recently
  versions.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  return {
    nxVersions: versions.slice(-4),
    tools: [...tools.values()],
    programs: [...programs.values()].sort((a, b) => (a.number ?? 1e9) - (b.number ?? 1e9) || a.name.localeCompare(b.name)),
    camNodes,
  }
}
