import { describe, expect, it } from 'bun:test'
import zlib from 'zlib'
import { isOperationName, readNxCamFile, toolFromName, toolFromOperationName, withStoredSizes } from '../src/modules/engineering/nxImport/nxCamFile'
import { readNxFileParams } from '../src/modules/engineering/nxImport/nxParams'
import { parseNxExport } from '../src/modules/engineering/nxImport/nxExport'
import { planFromExport, planFromFile, type PlanShop } from '../src/modules/engineering/nxImport/nxPlan'
import { NX_EXPORT_JOURNAL, NX_EXPORT_VERSION } from '../src/modules/engineering/nxImport/nxExportJournal'
import { nxPreviewQuerySchema } from '../src/modules/engineering/nxImport/nxImport.validation'

// A record the way an NX part stores a CAM object: class header, the name (length = name + 2), a zero, then what follows
const HEADER = Buffer.from([0x06, 0x00, 0xf0, 0x05, 0x80, 0x8a, 0x00, 0xa7, 0x01, 0x66, 0x80, 0xaf, 0x03])
const named = (name: string, after: Buffer, ref = 0xaf) => Buffer.concat([HEADER.subarray(0, 11), Buffer.from([ref, 0x03]), Buffer.from([name.length + 2]), Buffer.from(name, 'latin1'), Buffer.from([0]), after])
const zero = (s: string) => Buffer.concat([Buffer.from(s, 'latin1'), Buffer.from([0])])
const toolRecord = (name: string) => named(name, Buffer.concat([Buffer.from([0x02, 0xa6, 0x6b, 0x04, 0x01, 0x2f, 0x03, 0x06]), zero('Tool'), Buffer.from([0x03, 0x08]), zero('Legend')]))
const programRecord = (name: string) => named(name, Buffer.from([0x00, 0x02, 0x7a, 0x80, 0xa0, 0x04, 0x01, 0x01, 0x02]))
const rootRecord = (name: string) => named(name, Buffer.from([0x00, 0x02, 0x7a, 0x80, 0xa0, 0x04]))
const ncmRecord = () => named('NCM', Buffer.from([0x00, 0x02, 0xe0, 0x3c]))

const partFile = (store: Buffer) => Buffer.concat([Buffer.from('SPLMSSTR'), Buffer.alloc(40), Buffer.from('(NX 12.0.1.7 NX1201_7_delta., 25Jan2018\0NX 8.5.0.23\0'), store])

const store = Buffer.concat([
  rootRecord('NC_PROGRAM'),
  programRecord('N013_16-SPECIAL-CUTTER.MPF'), programRecord('N001_16.MPF'), programRecord('N002_16.MPF'),
  toolRecord('MILL-63'), toolRecord('MILL-10R2'), toolRecord('CARBIDE-DRILL-3.7'), toolRecord('BALL_8'), toolRecord('MILL'), toolRecord('CENTERDRILL'),
  ncmRecord(), ncmRecord(), ncmRecord(),
])

describe('tool names', () => {
  it('reads kind, diameter and corner radius from the name', () => {
    expect(toolFromName('MILL-63')).toEqual({ kind: 'mill', diameterMm: 63, cornerRadiusMm: null })
    expect(toolFromName('MILL-10R2')).toEqual({ kind: 'mill', diameterMm: 10, cornerRadiusMm: 2 })
    expect(toolFromName('MILL-16R.8')).toEqual({ kind: 'mill', diameterMm: 16, cornerRadiusMm: 0.8 })
    expect(toolFromName('MILL-9.99R2')).toEqual({ kind: 'mill', diameterMm: 9.99, cornerRadiusMm: 2 })
    expect(toolFromName('CARBIDE-DRILL-3.7')).toEqual({ kind: 'drill', diameterMm: 3.7, cornerRadiusMm: null })
    expect(toolFromName('BALL_8')).toEqual({ kind: 'ball', diameterMm: 8, cornerRadiusMm: 4 })
    expect(toolFromName('CHAMFER_16').kind).toBe('chamfer')
    expect(toolFromName('CENTERDRILL')).toEqual({ kind: 'spot', diameterMm: null, cornerRadiusMm: null })
  })
  it('does not take a radius larger than the tool allows', () => {
    expect(toolFromName('MILL-4R9').cornerRadiusMm).toBeNull()
  })
})

describe('NX part file', () => {
  it('finds the tools, the NC programs in number order, the NX versions and the CAM nodes', () => {
    const r = readNxCamFile(partFile(store))
    expect(r.tools.map(t => t.name)).toEqual(['MILL-63', 'MILL-10R2', 'CARBIDE-DRILL-3.7', 'BALL_8', 'MILL', 'CENTERDRILL'])
    expect(r.programs.map(p => `${p.number}:${p.name}`)).toEqual(['1:N001_16.MPF', '2:N002_16.MPF', '13:N013_16-SPECIAL-CUTTER.MPF'])
    expect(r.nxVersions).toEqual(['NX 8.5.0.23', 'NX 12.0.1.7'])
    expect(r.camNodes).toBe(3)
  })
  it('reads a store that is compressed inside the file', () => {
    const r = readNxCamFile(Buffer.concat([Buffer.from('SPLMSSTR'), Buffer.alloc(16), zlib.deflateSync(store)]))
    expect(r.tools).toHaveLength(6)
    expect(r.programs).toHaveLength(3)
  })
  it('returns empty lists for a file without a CAM tree', () => {
    const r = readNxCamFile(partFile(Buffer.from('nothing here')))
    expect(r.tools).toEqual([])
    expect(r.programs).toEqual([])
  })
})

const shop: PlanShop = { machineType: 'VMC', toolChangeSec: 6, recordedSetups: [] }

describe('NX export file', () => {
  const file = JSON.stringify({
    format: 'spindleiq-nx-cam', version: 1, partName: 'PI-694', nxVersion: 'NX 12',
    tools: [
      { name: 'MILL-63', kind: 'face', diameterMm: 63, lengthMm: 120, number: 1 },
      { name: 'MILL-10R2', diameterMm: null, number: 2 },
      { name: 'MILL-63', diameterMm: 99 },
    ],
    setups: [
      { name: 'MCS_TOP', operations: [
        { name: 'FACE_1', type: 'FaceMilling', tool: 'MILL-63', program: 'N001_16', toolpathMin: 4.5, spindleRpm: 1000, feedMmMin: 800 },
        { name: 'ROUGH_1', tool: 'MILL-10R2', program: 'N001_16', toolpathMin: 10.25 },
        { name: 'FINISH_1', tool: 'MILL-10R2', program: 'N002_16', toolpathMin: null },
        { name: 'FACE_2', tool: 'MILL-63', toolpathMin: '2' },
      ] },
      { name: 'EMPTY', operations: [] },
      'junk',
    ],
    programs: [{ name: 'N001_16', members: ['FACE_1', 'ROUGH_1'] }, { nope: 1 }],
    problems: ['tool X: no builder', 5],
  })

  it('is read tolerantly: wrong shapes are dropped, sizes fall back to the name', () => {
    const d = parseNxExport(file)
    expect(d.partName).toBe('PI-694')
    expect(d.tools.map(t => [t.name, t.diameterMm, t.sizeFrom])).toEqual([['MILL-63', 63, 'NX'], ['MILL-10R2', 10, 'NAME']])
    expect(d.tools[1].cornerRadiusMm).toBe(2)
    expect(d.setups).toHaveLength(1)
    expect(d.setups[0].operations.map(o => o.toolpathMin)).toEqual([4.5, 10.25, null, 2])
    expect(d.programs).toEqual([{ name: 'N001_16', members: ['FACE_1', 'ROUGH_1'] }])
    expect(d.problems).toEqual(['tool X: no builder'])
  })
  it('refuses a file that is not an NX export, in plain words', () => {
    expect(() => parseNxExport('not json')).toThrow(/not an NX export/)
    expect(() => parseNxExport('{"format":"other"}')).toThrow(/not an NX export/)
    expect(() => parseNxExport('{"format":"spindleiq-nx-cam","version":99}')).toThrow(/newer journal/)
  })

  it('plans one step per setup: cutting time from NX plus tool changes, tools in order of first use with cutting data', () => {
    const p = planFromExport(parseNxExport(file), shop)
    expect(p.source).toBe('EXPORT')
    expect(p.steps).toHaveLength(1)
    const s = p.steps[0]
    // 4.5 + 10.25 + 2 = 16.75 min of cutting; tool changes MILL-63 → MILL-10R2 → MILL-63 = 3 loads × 6 s = 0.3 min
    expect(s.cuttingMin).toBe(16.75)
    expect(s.toolChangeMin).toBe(0.3)
    expect(s.cycleTimeMin).toBe(17.05)
    expect(s.timedOperations).toBe(3)
    expect(s.loadUnloadTimeMin).toBe(1)
    expect(s.tools.map(t => t.name)).toEqual(['MILL-63', 'MILL-10R2'])
    // Ø63 at 1000 rpm = 197.92 m/min; 800 mm/min ÷ 1000 rpm = 0.8 mm/rev
    expect(s.tools[0].cuttingSpeedMmin).toBe(197.92)
    expect(s.tools[0].feedMmRev).toBe(0.8)
    expect(s.tools[1].cuttingSpeedMmin).toBeNull()
    expect(s.programs).toEqual(['N001_16', 'N002_16'])
    expect(s.setupTimeFrom).toBe('ALLOWANCE')
    expect(p.notes.join(' ')).toMatch(/3 of 4 operations/)
    expect(p.notes.join(' ')).toMatch(/read from the tool name/)
  })
  it('leaves the cycle time empty, and says so, when NX gave no machining time', () => {
    const p = planFromExport(parseNxExport(JSON.stringify({ format: 'spindleiq-nx-cam', version: 1, setups: [{ name: 'S', operations: [{ name: 'A', tool: 'MILL-6' }] }] })), shop)
    expect(p.steps[0].cycleTimeMin).toBeNull()
    expect(p.notes.join(' ')).toMatch(/no machining time/)
  })
  it('uses the shop\'s recorded setup time when there are five or more', () => {
    const p = planFromExport(parseNxExport(file), { ...shop, recordedSetups: [30, 40, 50, 60, 70] })
    expect(p.steps[0].setupTimeMin).toBe(50)
    expect(p.steps[0].setupTimeFrom).toBe('RECORDED')
  })
})

describe('NX export written by journal version 2', () => {
  const v2 = JSON.stringify({
    format: 'spindleiq-nx-cam', version: 2, partName: 'PI-694',
    tools: [
      { name: 'MILL-63', diameterMm: null, lengthMm: null, uf: { diameterMm: 63, lengthMm: 120, fluteLengthMm: 40 } },
      { name: 'MILL-10R2', diameterMm: 10, cornerRadiusMm: 2, lengthMm: 75, fluteLengthMm: 50 },
    ],
    setups: [{ name: 'MCS_TOP', operations: [
      { name: 'FACE_1', tool: 'MILL-63', program: 'N002_16', toolpathMin: null, uf: { toolpathMin: 4.5, spindleRpm: 1000 }, feedValue: 800, feedUnit: 'FeedRateUnit.Mmpm', depthOfCutMm: 2.5, pathLengthMm: 3600 },
      { name: 'ROUGH_1', tool: 'MILL-10R2', program: 'N001_16', toolpathMin: 10.25, spindleRpm: 3000, feedValue: 0.1, feedUnit: 'FeedRateUnit.Mmpr' },
      { name: 'CHAMFER_1', tool: 'MILL-10R2', program: 'N013_16', toolpathMin: 1, feedValue: 30, feedUnit: 'FeedRateUnit.Ipm' },
    ] }],
    programs: [{ name: 'N001_16', members: ['ROUGH_1'] }, { name: 'N002_16', members: ['FACE_1'] }, { name: 'N013_16', members: ['CHAMFER_1'] }],
  })

  it('falls back to NX\'s own parameter numbers, understands the feed unit and never converts inches', () => {
    const d = parseNxExport(v2)
    expect(d.tools[0]).toMatchObject({ diameterMm: 63, lengthMm: 120, sizeFrom: 'NX', lengthIsDefault: false })
    // 75 long with a 50 flute is NX's default: nobody measured the tool
    expect(d.tools[1]).toMatchObject({ lengthMm: null, lengthIsDefault: true })
    const [face, rough, chamfer] = d.setups[0].operations
    expect(face).toMatchObject({ toolpathMin: 4.5, spindleRpm: 1000, feedMmMin: 800, feedMmRev: null, depthOfCutMm: 2.5, pathLengthMm: 3600 })
    expect(rough).toMatchObject({ feedMmMin: null, feedMmRev: 0.1 })
    expect(chamfer).toMatchObject({ feedMmMin: null, feedMmRev: null })
  })
  it('is one step per NX setup by default, runs the operations in NX\'s program order and says programs are an option', () => {
    const p = planFromExport(parseNxExport(v2), shop)
    expect(p.steps).toHaveLength(1)
    expect(p.steps[0].operations.map(o => o.name)).toEqual(['ROUGH_1', 'FACE_1', 'CHAMFER_1'])
    expect(p.steps[0].operations[1].detail).toBe('1000 rpm · 800 mm/min · ap 2.5 mm · path 3600 mm')
    expect(p.grouping).toEqual({ used: 'setup', options: [{ value: 'setup', steps: 1 }, { value: 'program', steps: 3 }] })
    expect(p.notes.join(' ')).toMatch(/one NX setup.*3 NC programs/)
    expect(p.notes.join(' ')).toMatch(/default length/)
    // cutting data: from mm/min and rpm, and from a feed NX holds per revolution
    expect(p.steps[0].tools.find(t => t.name === 'MILL-63')).toMatchObject({ cuttingSpeedMmin: 197.92, feedMmRev: 0.8, lengthMm: 120 })
    expect(p.steps[0].tools.find(t => t.name === 'MILL-10R2')).toMatchObject({ cuttingSpeedMmin: 94.25, feedMmRev: 0.1, lengthMm: null })
  })
  it('makes one step per NC program, in NX\'s program order, when asked', () => {
    const p = planFromExport(parseNxExport(v2), shop, 'program')
    expect(p.steps.map(s => s.nxSetup)).toEqual(['N001_16', 'N002_16', 'N013_16'])
    // cutting time from NX + one tool load (6 s) per step
    expect(p.steps.map(s => s.cycleTimeMin)).toEqual([10.35, 4.6, 1.1])
    expect(p.steps[0].tools.map(t => t.name)).toEqual(['MILL-10R2'])
    expect(p.grouping?.used).toBe('program')
    expect(p.notes.join(' ')).not.toMatch(/one NX setup/)
  })
  it('accepts only the two ways of cutting steps in the preview query', () => {
    expect(nxPreviewQuerySchema.parse({}).groupBy).toBeUndefined()
    expect(nxPreviewQuerySchema.parse({ groupBy: 'program' }).groupBy).toBe('program')
    expect(() => nxPreviewQuerySchema.parse({ groupBy: 'tool' })).toThrow()
  })
})

describe('part file plan', () => {
  it('makes one step with the shop\'s tools, leaves out NX\'s unsized defaults and never invents times', () => {
    const p = planFromFile(readNxCamFile(partFile(store)), 'PI-694', shop)
    expect(p.source).toBe('PART_FILE')
    expect(p.steps).toHaveLength(1)
    expect(p.steps[0].tools.map(t => t.name)).toEqual(['MILL-63', 'MILL-10R2', 'CARBIDE-DRILL-3.7', 'BALL_8', 'CENTERDRILL'])
    expect(p.steps[0].cycleTimeMin).toBeNull()
    expect(p.steps[0].programs).toHaveLength(3)
    expect(p.notes.join(' ')).toMatch(/journal/)
  })
  it('says so when the file has no CAM work', () => {
    const p = planFromFile(readNxCamFile(partFile(Buffer.from('x'))), 'A', shop)
    expect(p.steps).toEqual([])
    expect(p.notes.join(' ')).toMatch(/no CAM tools/)
  })
})

describe('NX journal', () => {
  it('is plain text with the format marker and no template leftovers', () => {
    expect(NX_EXPORT_JOURNAL).toContain('spindleiq-nx-cam')
    expect(NX_EXPORT_JOURNAL).not.toContain('${')
    expect(NX_EXPORT_JOURNAL).not.toContain('`')
  })
  it('is version 2 and calls the NX Open members the reference lists (checked by name, never run in a real NX)', () => {
    expect(NX_EXPORT_VERSION).toBe(2)
    for (const name of ['GetToolpathTime', 'GetToolpathCuttingTime', 'GetToolpathLength', 'ParentGeometry', 'ParentProgramOrder', 'ParentMachineTool',
      'TlDiameterBuilder', 'TlHeightBuilder', 'TlFluteLnBuilder', 'TlCor1RadBuilder', 'TlDescription', 'SpindleRpmBuilder', 'FeedCutBuilder', 'DepthPerCut', 'AskDoubleValue']) {
      expect(NX_EXPORT_JOURNAL).toContain(name)
    }
    // members that do not exist (the first version guessed them) are not called any more
    expect(NX_EXPORT_JOURNAL).not.toContain('CreateFixedContourBuilder')
    expect(NX_EXPORT_JOURNAL).not.toContain('b.Description')
  })
  it('has no f-strings (NX 12 ships an old Python)', () => {
    expect(NX_EXPORT_JOURNAL).not.toMatch(/\bf"/)
    expect(NX_EXPORT_JOURNAL).not.toMatch(/\bf'/)
  })
})

// ── The numbers an NX part keeps (nxParams.ts) ───────────────────────────────────────────────────────────────
// NX writes a double as 8 big-endian bytes with the exponent lowered by 0xFE; a round value may be cut to 50 b1 b2 b3 00
const shifted = (x: number) => {
  const b = Buffer.alloc(8)
  b.writeDoubleBE(x)
  const out = Buffer.alloc(8)
  out.writeBigUInt64BE(b.readBigUInt64BE() - (0xFEn << 52n))
  return out
}
const value = (x: number) => {
  if (x === 0) return Buffer.from([0, 0])
  const b = shifted(x)
  return b[0] === 0x30 && b.subarray(4).every(c => c === 0) ? Buffer.concat([Buffer.from([0x50]), b.subarray(1, 4), Buffer.from([0])]) : Buffer.concat([b, Buffer.from([0])])
}
const idBytes = (id: number) => (id < 0x1000 ? Buffer.from([0x80 | (id >> 8), id & 0xff]) : Buffer.from([0xa0, id >> 8, id & 0xff]))
const param = (id: number, x: number) => Buffer.concat([idBytes(id), Buffer.from([1, 1]), value(x)])
const gap = Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff])
const toolBlock = (dia: number, len: number | null, flute: number | null, radius: number | null) => Buffer.concat([
  param(1000, dia), ...(radius != null ? [param(1005, radius)] : []), ...(len != null ? [param(1001, len)] : []), ...(flute != null ? [param(1002, flute)] : []), gap])
const opBlock = (rpm: number, vc: number, minutes: number, cutMin: number) => Buffer.concat([
  param(0x1c23, 50), param(0x8e, minutes), param(0x94, cutMin), param(0xfa3, vc), param(0xfa5, rpm), gap])
const pathTable = (paths: number[]) => Buffer.concat(paths.flatMap(p => [param(0x8f, p), gap]))

// 3 distinct operations; the first appears twice (NX keeps copies). feeds 600, 1300, 400 mm/min.
const ops = [
  { rpm: 3200, vc: 321, path: 300, feed: 600 },
  { rpm: 800, vc: 100, path: 1300, feed: 1300 },
  { rpm: 2600, vc: 130, path: 200, feed: 400 },
  { rpm: 3200, vc: 321, path: 300, feed: 600 },
]
const opStore = (list = ops, paths = list.map(o => o.path)) => Buffer.concat([
  pathTable(paths), gap, ...list.map(o => opBlock(o.rpm, o.vc, o.path / o.feed, o.path / o.feed * 0.9)),
])

describe('NX stored numbers', () => {
  it('reads tool diameter, length, flute length and corner radius, and skips holder blocks', () => {
    const buf = Buffer.concat([toolBlock(9.99, 75, 50, 2), toolBlock(63, null, null, 0), toolBlock(3.58, 50, 35, null),
      Buffer.concat([param(1000, 45), param(0x158, 50), gap])])
    const r = readNxFileParams(partFile(buf))
    expect(r.toolBlocks).toEqual([
      { diameterMm: 9.99, lengthMm: 75, fluteLengthMm: 50, cornerRadiusMm: 2 },
      { diameterMm: 63, lengthMm: null, fluteLengthMm: null, cornerRadiusMm: 0 },
      { diameterMm: 3.58, lengthMm: 50, fluteLengthMm: 35, cornerRadiusMm: null },
    ])
  })
  it('reads spindle speed, cutting speed, machining time, path and feed per operation, and counts copies once', () => {
    const r = readNxFileParams(partFile(opStore()))
    expect(r.operationRecords).toBe(4)
    expect(r.operations).toHaveLength(3)
    expect(r.operations[1]).toMatchObject({ spindleRpm: 800, cuttingSpeedMmin: 100, pathMm: 1300, feedMmMin: 1300, diameterFromSpeedMm: 39.8 })
    expect(r.operations[1].machiningMin).toBeCloseTo(1, 5)
    expect(r.operations[1].cuttingMin).toBeCloseTo(0.9, 5)
  })
  it('does not use path lengths when they do not pair with the operations (feeds would not come out round)', () => {
    const r = readNxFileParams(partFile(opStore(ops, [301.7, 913.3, 77.1, 481.9])))
    expect(r.operationRecords).toBe(4)
    expect(r.operations).toHaveLength(3)
    expect(r.operations.every(o => o.pathMm == null && o.feedMmMin == null)).toBe(true)
    expect(r.operations[0].machiningMin).toBeCloseTo(0.5, 5)
  })
  it('reads the same numbers from a compressed store', () => {
    const r = readNxFileParams(Buffer.concat([Buffer.from('SPLMSSTR'), Buffer.alloc(16), zlib.deflateSync(Buffer.concat([opStore(), toolBlock(10, 75, 50, 0)]))]))
    expect(r.operations).toHaveLength(3)
    expect(r.toolBlocks).toHaveLength(1)
  })
  it('returns nothing for a file without them', () => {
    const r = readNxFileParams(partFile(Buffer.from('nothing here')))
    expect(r).toEqual({ toolBlocks: [], operations: [], operationRecords: 0, copiesMin: 0 })
  })
})

describe('tool sizes stored in the file', () => {
  const tool = (name: string) => ({ name, ...toolFromName(name) })
  it('gives a tool the length of the block with its diameter and radius', () => {
    const [t] = withStoredSizes([tool('MILL-10R2')], [{ diameterMm: 10, lengthMm: 80, fluteLengthMm: 40, cornerRadiusMm: 2 }])
    expect(t).toMatchObject({ lengthMm: 80, fluteLengthMm: 40, sizeFrom: 'FILE' })
  })
  it('does not give a square tool the length of a radius tool of the same diameter', () => {
    const [t] = withStoredSizes([tool('MILL-10')], [{ diameterMm: 10, lengthMm: 80, fluteLengthMm: 40, cornerRadiusMm: 2 }])
    expect(t.lengthMm).toBeUndefined()
    expect(t.sizeFrom).toBeUndefined()
  })
  it('uses a length only when every block of that diameter agrees', () => {
    const blocks = [{ diameterMm: 3.8, lengthMm: 75, fluteLengthMm: 50, cornerRadiusMm: null }, { diameterMm: 3.8, lengthMm: 50, fluteLengthMm: 50, cornerRadiusMm: null }]
    const [t] = withStoredSizes([tool('DRILL-3.8')], blocks)
    expect(t.lengthMm).toBeNull()
    expect(t.fluteLengthMm).toBe(50)
  })
})

describe('part file plan with stored numbers', () => {
  const toolsAndOps = Buffer.concat([
    rootRecord('NC_PROGRAM'), toolRecord('MILL-32'), toolRecord('MILL-16'), toolRecord('MILL-16R2'), toolRecord('DRILL-3.8'),
    toolBlock(32, 90, 40, 0), toolBlock(3.8, 75, 50, null), opStore(),
  ])
  it('adds NX\'s machining times to a cycle time with one tool change per tool, and ties cutting data to a tool of a unique diameter', () => {
    const p = planFromFile(readNxCamFile(partFile(toolsAndOps)), 'X', shop)
    const s = p.steps[0]
    // 300/600 + 1300/1300 + 200/400 = 0.5 + 1 + 0.5 minutes, 4 tools × 6 s = 0.4
    expect(s.cuttingMin).toBe(2)
    expect(s.toolChangeMin).toBe(0.4)
    expect(s.cycleTimeMin).toBe(2.4)
    expect(s.timedOperations).toBe(3)
    expect(s.operations).toHaveLength(3)
    const mill32 = s.tools.find(t => t.name === 'MILL-32')!
    expect(mill32).toMatchObject({ lengthMm: 90, sizeFrom: 'NX', cuttingSpeedMmin: 321, feedMmRev: 0.1875 })
    // two tools of Ø16 in the file: no operation is guessed for either
    expect(s.tools.find(t => t.name === 'MILL-16')).toMatchObject({ cuttingSpeedMmin: null, feedMmRev: null })
    expect(p.notes.join(' ')).toMatch(/3 operations/)
    expect(p.notes.join(' ')).toMatch(/1 copies|1 copy|copies of the same/)
    // Ø3.8 still has NX's default 75 / 50: never measured, so no length is taken
    expect(s.tools.find(t => t.name === 'DRILL-3.8')!.lengthMm).toBeNull()
    expect(p.notes.join(' ')).toMatch(/1 tool has NX's default length/)
    expect(p.notes.join(' ')).toMatch(/min higher/)
  })
  it('keeps the cycle time empty when the file holds no machining times', () => {
    const p = planFromFile(readNxCamFile(partFile(store)), 'X', shop)
    expect(p.steps[0].cycleTimeMin).toBeNull()
    expect(p.notes.join(' ')).toMatch(/no machining times/)
  })
})

describe('NX files that name their records differently', () => {
  it('reads tools, programs and CAM nodes when the header reference byte is not the usual one', () => {
    const other = Buffer.concat([
      rootRecord('NC_PROGRAM'), named('N001_16.MPF', Buffer.from([0x00, 0x02, 0x7a, 0x80, 0xa0, 0x04]), 0x85),
      named('MILL-80', Buffer.concat([Buffer.from([0x02, 0xa6, 0x6b, 0x04, 0x01, 0x2f, 0x03, 0x06]), zero('Tool'), Buffer.from([0x03, 0x08]), zero('Legend')]), 0x85),
      named('NCM', Buffer.from([0x00, 0x02, 0xe0, 0x3c]), 0x85), named('NCM', Buffer.from([0x00, 0x02, 0xe0, 0x3c]), 0x85),
    ])
    const r = readNxCamFile(partFile(other))
    expect(r.tools.map(t => t.name)).toEqual(['MILL-80'])
    expect(r.programs.map(p => p.name)).toEqual(['N001_16.MPF'])
    expect(r.camNodes).toBe(2)
  })
})

describe('operation names in a part file', () => {
  const tools = ['MILL-2EM', 'MILL-6EM', 'MILL-16EM', '12EM', 'MILL-8EM', 'CD-3', 'CHAMFER_16', 'BALL_2', '3BALL']
  it('knows the shop\'s numbered names and not solids or bare numbers', () => {
    expect(['35_6EM_', '1_40FMC_RF', '38-TAP', '9_3EM_RF'].every(isOperationName)).toBe(true)
    expect(['08_solid1', '51', 'PLATE-1-S1', 'STEP1HOLE_6'].some(isOperationName)).toBe(false)
  })
  it('points to a tool only when exactly one tool has that word (6EM is not 16EM)', () => {
    expect(toolFromOperationName('35_6EM_', tools)).toBe('MILL-6EM')
    expect(toolFromOperationName('8_8EM_', tools)).toBe('MILL-8EM')
    expect(toolFromOperationName('28_2EM_RF', tools)).toBe('MILL-2EM')
    expect(toolFromOperationName('37_16CHF', tools)).toBeNull()
    expect(toolFromOperationName('9_3EM_RF', tools)).toBeNull()
  })
})
