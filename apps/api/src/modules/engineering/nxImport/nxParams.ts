// The numbers an NX part file keeps for its CAM work: tool sizes, and per operation the spindle speed, cutting speed,
// feed and machining time. Worked out on one real NX 12 part (PI-694) by comparing known tool sizes (9.99, 9.98, 15.99,
// 3.58 …) with the bytes, and checked by the numbers agreeing with each other: feeds come out as round figures
// (200, 250, 300, 400, 500, 600, 650 mm/min), and cutting speed × 1000 ÷ (π × spindle speed) gives the tool diameters
// (31.9, 15.9, 39.8, 45.0, 80.0).
//
// How NX writes a number in its object store:
//   id      0x80+hi, lo (2 bytes) or 0xa0, hi, lo (3 bytes)   — NX's own parameter number (UF_PARAM: 1000 = tool diameter)
//   flags   01 01 | 01 02 | 05 01
//   value   a double as 8 big-endian bytes with the exponent field lowered by 0xFE (30 4f fa e1 47 ae 14 7b = 15.99),
//           or, for round or short values, 50 b1 m1 m2 00 = the same double with only b1, m1, m2 kept (50 64 00 00 00 = 40,
//           50 2e 66 66 00 = 3.8), or 02 00 = the whole number 2 (corner radius)
//
// An operation's block (starting at parameter 0x1c23) holds the spindle speed (0xfa5), cutting speed (0xfa3), machining
// time in minutes (0x8e, of which 0x94 is the cutting part). Its path length in mm (0x8f) sits in a second table, in the
// same order. Path ÷ time comes out as a round feed (250, 400, 600, 1300, 1600 mm/min …) for every operation, which is
// how the pairing is checked: if the feeds do not come out round, the path lengths are not used.
//
// What is NOT known: which operation belongs to which setup or tool (that needs NX's links between records), and depths
// of cut. Nothing here guesses them. The file also keeps each operation twice or more (copies), so identical ones are
// counted once and the count of copies is reported.
import zlib from 'zlib'

const SHIFT = 0xFEn << 52n
const MASK = 0xFFFFFFFFFFFFFFFFn

const doubleOf = (bits: bigint) => {
  const out = Buffer.alloc(8)
  out.writeBigUInt64BE((bits + SHIFT) & MASK)
  return out.readDoubleBE()
}
/** Six significant digits: what a trimmed value (3.8 kept to 20 bits) and rounding noise are cleaned to */
const clean = (x: number) => Number(x.toPrecision(6))

const FIRST_OF_DOUBLE = (b: number) => (b >= 0x2e && b <= 0x31) || (b >= 0xae && b <= 0xb1)

interface Token { id: number; value: number; at: number; next: number }

/** One record at `p`: parameter id, flags, value. null when the bytes are not a record. */
function tokenAt(buf: Buffer, p: number): Token | null {
  let id: number
  let q: number
  const b = buf[p]
  if (b >= 0x80 && b < 0xa0) { id = ((b & 0x1f) << 8) | buf[p + 1]; q = p + 2 }
  else if (b === 0xa0) { id = (buf[p + 1] << 8) | buf[p + 2]; q = p + 3 }
  else return null
  const flagsOk = (buf[q] === 1 && (buf[q + 1] === 1 || buf[q + 1] === 2)) || (buf[q] === 5 && buf[q + 1] === 1)
  if (!flagsOk) return null
  q += 2
  let value: number
  if (buf[q] === 0x50 && buf[q + 4] === 0) {
    value = clean(doubleOf((0x30n << 56n) | (BigInt(buf[q + 1]) << 48n) | (BigInt(buf[q + 2]) << 40n) | (BigInt(buf[q + 3]) << 32n)))
    q += 5
  } else if (FIRST_OF_DOUBLE(buf[q]) && q + 8 <= buf.length) {
    value = clean(doubleOf(buf.readBigUInt64BE(q)))
    q += 8
    if (buf[q] === 0) q++
  } else if (buf[q] === 0x02 && buf[q + 1] === 0x00) { value = 2; q += 2 }
  else if (buf[q] === 0x00 && buf[q + 1] === 0x00) { value = 0; q += 2 }
  else return null
  if (!Number.isFinite(value) || Math.abs(value) > 1e9) return null
  return { id, value, at: p, next: q }
}

function tokensIn(buf: Buffer, from: number, to: number): Token[] {
  const out: Token[] = []
  for (let p = Math.max(0, from); p < Math.min(buf.length - 12, to);) {
    const t = tokenAt(buf, p)
    if (t) { out.push(t); p = t.next } else p++
  }
  return out
}

// NX parameter numbers (UF_PARAM)
const TL_DIAMETER = 1000
const TL_LENGTH = 1001
const TL_FLUTE_LENGTH = 1002
const TL_CORNER_RADIUS = 1005
const OP_SPINDLE_RPM = 0xfa5
const OP_CUTTING_SPEED = 0xfa3
const OP_BLOCK_START = 0x1c23
const OP_TIME_TOTAL = 0x8e
const OP_TIME_CUTTING = 0x94
const OP_PATH_MM = 0x8f
/** Holder / shank blocks carry the same diameter number: their own ids tell them apart from a cutting tool */
const NOT_A_TOOL = [0x158, 0x187]

export interface NxToolBlock { diameterMm: number; lengthMm: number | null; fluteLengthMm: number | null; cornerRadiusMm: number | null }

export interface NxOperationParams {
  spindleRpm: number
  /** m/min as NX stores it (rounded to a whole number by NX) */
  cuttingSpeedMmin: number | null
  /** Tool diameter that cutting speed and spindle speed agree on (an R-tool's effective diameter is smaller than its size) */
  diameterFromSpeedMm: number | null
  /** Feed NX used for the time: path length ÷ machining time (mm/min); null when the path is not available */
  feedMmMin: number | null
  /** Tool path length, mm */
  pathMm: number | null
  /** Machining time NX has for the operation, minutes (cutting and the moves between); null when it has none */
  machiningMin: number | null
  /** The cutting part of it */
  cuttingMin: number | null
}

export interface NxFileParams {
  toolBlocks: NxToolBlock[]
  /** Distinct operations (identical copies counted once) */
  operations: NxOperationParams[]
  /** Operations with a spindle speed found, before copies were merged */
  operationRecords: number
  /** Machining minutes of the merged copies: what the total would be higher by if they are real operations */
  copiesMin: number
}

function* regions(buf: Buffer): Generator<Buffer> {
  yield buf
  let opened = 0
  for (let i = 0; i < buf.length - 2 && opened < 400; i++) {
    if (buf[i] !== 0x78 || ![0x01, 0x5e, 0x9c, 0xda].includes(buf[i + 1])) continue
    opened++
    try {
      const out = zlib.inflateSync(buf.subarray(i), { maxOutputLength: 128 * 1024 * 1024, finishFlush: zlib.constants.Z_SYNC_FLUSH })
      if (out.length > 200) yield out
    } catch { /* not a stream */ }
  }
}

function toolBlocksIn(buf: Buffer): NxToolBlock[] {
  const starts: number[] = []
  // id 1000 as 0x83 0xe8, then the flags 01 01
  for (let i = buf.indexOf(0x83); i >= 0 && i < buf.length - 4; i = buf.indexOf(0x83, i + 1)) {
    if (buf[i + 1] === 0xe8 && buf[i + 2] === 1 && buf[i + 3] === 1) starts.push(i)
  }
  const blocks: NxToolBlock[] = []
  for (let k = 0; k < starts.length; k++) {
    const end = Math.min(starts[k + 1] ?? Infinity, starts[k] + 400)
    const rec = new Map<number, number>()
    for (let p = starts[k]; p < end;) {
      const t = tokenAt(buf, p)
      if (!t) break
      rec.set(t.id, t.value)
      p = t.next
    }
    const dia = rec.get(TL_DIAMETER)
    if (!dia || dia <= 0 || dia > 500 || NOT_A_TOOL.some(id => rec.has(id))) continue
    if (!rec.has(TL_LENGTH) && !rec.has(TL_FLUTE_LENGTH) && !rec.has(TL_CORNER_RADIUS)) continue
    blocks.push({ diameterMm: dia, lengthMm: rec.get(TL_LENGTH) ?? null, fluteLengthMm: rec.get(TL_FLUTE_LENGTH) ?? null, cornerRadiusMm: rec.get(TL_CORNER_RADIUS) ?? null })
  }
  return blocks
}

const round1 = (n: number) => Math.round(n * 10) / 10

/** True when most feeds are round figures: how a correct pairing of path lengths with times shows itself */
function feedsLookRound(feeds: number[]): boolean {
  if (feeds.length < 3) return false
  const round = feeds.filter(f => f >= 10 && Math.abs(f - Math.round(f / 10) * 10) <= f * 0.002).length
  return round / feeds.length >= 0.7
}

function operationsIn(buf: Buffer): { ops: NxOperationParams[]; records: number } {
  const anchors: number[] = []
  // id 0xfa5 as 0x8f 0xa5 followed by the flags
  for (let i = buf.indexOf(0x8f); i >= 0 && i < buf.length - 3; i = buf.indexOf(0x8f, i + 1)) {
    if (buf[i + 1] === 0xa5 && (buf[i + 2] === 1 || buf[i + 2] === 5)) anchors.push(i)
  }
  if (!anchors.length) return { ops: [], records: 0 }
  const tokens = tokensIn(buf, anchors[0] - 700, anchors[anchors.length - 1] + 300)
  const blocks: Map<number, number>[] = []
  let cur: Map<number, number> | null = null
  for (const t of tokens) {
    if (t.id === OP_BLOCK_START) { cur = new Map(); blocks.push(cur) }
    if (cur && !cur.has(t.id)) cur.set(t.id, t.value)
  }
  // Path lengths: one per operation record, in a table before the blocks, in the same order
  const paths = tokensIn(buf, 0, buf.length).filter(t => t.id === OP_PATH_MM).map(t => t.value)
  let pathOf: (number | null)[] = blocks.map(() => null)
  if (paths.length === blocks.length) {
    const feeds = blocks.flatMap((b, i) => { const t = b.get(OP_TIME_TOTAL); return t && t > 0 ? [paths[i] / t] : [] })
    if (feedsLookRound(feeds)) pathOf = paths
  }
  const ops: NxOperationParams[] = []
  blocks.forEach((b, i) => {
    const rpm = b.get(OP_SPINDLE_RPM)
    if (!rpm || rpm <= 0) return
    const vc = b.get(OP_CUTTING_SPEED) ?? null
    const time = b.get(OP_TIME_TOTAL) ?? null
    const path = pathOf[i]
    ops.push({
      spindleRpm: rpm,
      cuttingSpeedMmin: vc,
      diameterFromSpeedMm: vc ? round1(vc * 1000 / (Math.PI * rpm)) : null,
      feedMmMin: path != null && time ? Math.round(path / time) : null,
      pathMm: path != null ? round1(path) : null,
      machiningMin: time,
      cuttingMin: b.get(OP_TIME_CUTTING) ?? null,
    })
  })
  return { ops, records: ops.length }
}

/** NX keeps each operation more than once (copies for its views): identical ones are one operation */
function distinct(ops: NxOperationParams[]): { kept: NxOperationParams[]; copiesMin: number } {
  const seen = new Set<string>()
  let copiesMin = 0
  const kept = ops.filter(o => {
    // Copies differ in the last digits (NX recalculated them at different moments): compare to the shown precision
    const key = [o.spindleRpm, o.cuttingSpeedMmin, o.pathMm == null ? null : Math.round(o.pathMm), o.machiningMin == null ? null : o.machiningMin.toFixed(2)].join('|')
    if (seen.has(key)) { copiesMin += o.machiningMin ?? 0; return false }
    seen.add(key)
    return true
  })
  return { kept, copiesMin: Math.round(copiesMin * 100) / 100 }
}

/** Tool sizes and operation parameters stored in an NX part file. Empty lists when the file has none. */
export function readNxFileParams(buf: Buffer): NxFileParams {
  const toolBlocks: NxToolBlock[] = []
  const all: NxOperationParams[] = []
  let operationRecords = 0
  for (const r of regions(buf)) {
    toolBlocks.push(...toolBlocksIn(r))
    const found = operationsIn(r)
    all.push(...found.ops)
    operationRecords += found.records
  }
  const { kept, copiesMin } = distinct(all)
  return { toolBlocks, operations: kept, operationRecords, copiesMin }
}
