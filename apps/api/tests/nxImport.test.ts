import { describe, expect, it } from 'bun:test'
import zlib from 'zlib'
import { readNxCamFile, toolFromName } from '../src/modules/engineering/nxImport/nxCamFile'
import { parseNxExport } from '../src/modules/engineering/nxImport/nxExport'
import { planFromExport, planFromFile, type PlanShop } from '../src/modules/engineering/nxImport/nxPlan'
import { NX_EXPORT_JOURNAL } from '../src/modules/engineering/nxImport/nxExportJournal'

// A record the way an NX part stores a CAM object: class header, the name (length = name + 2), a zero, then what follows
const HEADER = Buffer.from([0x06, 0x00, 0xf0, 0x05, 0x80, 0x8a, 0x00, 0xa7, 0x01, 0x66, 0x80, 0xaf, 0x03])
const named = (name: string, after: Buffer) => Buffer.concat([HEADER, Buffer.from([name.length + 2]), Buffer.from(name, 'latin1'), Buffer.from([0]), after])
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
})
