// The routing planner's CAM run: shop rules (routeShop.ts) and how CAM's setups join the AI plan (camMerge.ts).
import { describe, expect, test } from 'bun:test'
import {
  camKindFor, camKindOfType, controlFor, cuttingFor, materialGroupOf, readThread, setupMinutes, stockFor, threadsFor, typeForKind,
  type CamMachineRow, type ShopMachine,
} from '@/modules/cam/routeShop'
import { straightDiameters, type CamPlan, type CamStep } from '@/modules/cam/cam.plan'
import { camSummaryText, makersOf, mergeCamSteps, type MergeDimension, type PlannedStep } from '@/modules/engineering/flow/camMerge'
import { readStepSolid } from '@/modules/cam/step'
import { findFeatures } from '@/modules/cam/features'
import { lathePrograms, levelDiameters, type LatheSettings } from '@/modules/cam/lathe'
import { flange, screw } from './helpers/stepWriter'

const types = ['VMC', 'HMC', 'VTL', 'LATHE', 'TURNING_CENTER', 'TURN_MILL', 'MILLING', 'BORING', 'DRILLING', 'TAPPING', 'GRINDING', 'EDM', 'WIRE_CUT', 'SAWING', 'WELDING', 'INSPECTION', 'OTHER'].map(code => ({ code, name: code }))
const machine = (machineType: string, over: Partial<ShopMachine> = {}): ShopMachine => ({ machineType, controlType: 'CNC', controllerMake: null, maxRpm: null, maxTurningDiaMm: null, axes: null, ...over })

describe('which routing steps CAM programs', () => {
  test('lathe and machining-centre types are programmed; saw, grinder, radial drill, EDM are not', () => {
    for (const c of ['LATHE', 'TURNING_CENTER', 'VTL', 'TURN_MILL']) expect(camKindOfType(c)).toBe('LATHE')
    for (const c of ['VMC', 'HMC', 'MILLING', 'BORING']) expect(camKindOfType(c)).toBe('VMC')
    for (const c of ['SAWING', 'GRINDING', 'DRILLING', 'TAPPING', 'EDM', 'WIRE_CUT', 'WELDING', 'INSPECTION', 'OTHER']) expect(camKindOfType(c)).toBeNull()
  })

  test('a company\'s own type is read from its code and name', () => {
    expect(camKindOfType('CNC_TL', 'CNC turning lathe')).toBe('LATHE')
    expect(camKindOfType('RAD', 'Radial drilling')).toBeNull()
    expect(camKindOfType('BT', 'Drill-tap centre')).toBe('VMC')
    expect(camKindOfType('CG', 'Cylindrical grinding')).toBeNull()
    expect(camKindOfType('MT', 'Mill-turn')).toBe('LATHE')
    expect(camKindOfType('VMC5', '5 axis machining centre')).toBe('VMC')
  })

  test('a type whose machines are all conventional is not programmed; a type with no machine yet is', () => {
    const machines = [machine('LATHE', { controlType: 'CONVENTIONAL' })]
    expect(camKindFor('LATHE', types, machines)).toBeNull()
    expect(camKindFor('TURNING_CENTER', types, machines)).toBe('LATHE')
    expect(camKindFor('LATHE', types, [...machines, machine('LATHE')])).toBe('LATHE')
  })

  test('the setups go to the usual CNC type, a bigger one when the part does not fit the lathes', () => {
    const machines = [machine('TURNING_CENTER', { maxTurningDiaMm: 300 }), machine('VTL', { maxTurningDiaMm: 1200 }), machine('VMC')]
    expect(typeForKind('LATHE', types, machines, { maxDia: 120 })).toBe('TURNING_CENTER')
    expect(typeForKind('LATHE', types, machines, { maxDia: 650 })).toBe('VTL')
    expect(typeForKind('VMC', types, machines, { maxDia: 120 })).toBe('VMC')
    // The type a routing step already names wins when it is of that kind
    expect(typeForKind('LATHE', types, machines, { maxDia: 120 }, 'TURN_MILL')).toBe('TURN_MILL')
    expect(typeForKind('LATHE', types, machines, { maxDia: 120 }, 'GRINDING')).toBe('TURNING_CENTER')
  })
})

describe('work material → ISO group', () => {
  test.each([
    ['EN8', 'P'], ['EN 19', 'P'], ['C45', 'P'], ['42CrMo4', 'P'], ['SAE 1045', 'P'], ['Mild steel IS 2062', 'P'], ['SS400', 'P'],
    ['SS304', 'M'], ['SS 316L', 'M'], ['1.4301', 'M'], ['17-4 PH', 'M'], ['Duplex 2205', 'M'],
    ['SS410', 'P'], ['AISI 420', 'P'], ['1.4021', 'P'],
    ['FG260', 'K'], ['SG 500/7', 'K'], ['Cast iron', 'K'], ['EN-GJL-250', 'K'],
    ['HE30', 'N'], ['Aluminium 6082', 'N'], ['Brass CZ121', 'N'], ['Phosphor bronze', 'N'], ['Delrin', 'N'],
    ['Inconel 718', 'S'], ['Titanium Gr 5', 'S'],
    ['EN24 hardened 55 HRC', 'H'], ['D2 58-60 HRC', 'H'],
  ])('%s is %s', (text, group) => { expect(materialGroupOf(text)).toBe(group as never) })

  test('unknown or empty material: null (the plan says steel is assumed)', () => {
    expect(materialGroupOf('Special alloy X')).toBeNull()
    expect(materialGroupOf('')).toBeNull()
    expect(materialGroupOf(null)).toBeNull()
  })
})

describe('cutting data', () => {
  test('without tool library data: the low end of the published range, drills as HSS-Co', () => {
    const p = cuttingFor('P')
    expect(p).toMatchObject({ turnVc: 180, drillVc: 20, tapVc: 10, millVc: 120, feedPerTooth: 0.04, roughFeed: 0.28, finishFeed: 0.12, depthOfCut: 0.75, threadVc: 80 })
    expect(p.notes[0]).toContain('turning, drilling (HSS-Co drill), tapping, milling (carbide end mill)')
    // Stainless is slower than steel, aluminium faster; hardened steel is drilled with carbide and cut shallower
    expect(cuttingFor('M').turnVc).toBe(120)
    expect(cuttingFor('N').turnVc).toBe(400)
    expect(cuttingFor('H')).toMatchObject({ drillVc: 40, depthOfCut: 0.5 })
    expect(cuttingFor('S').drillVc).toBe(5)
  })

  test('the shop\'s own tool library wins, as the median of its tools for that group', () => {
    const c = cuttingFor('P', [
      { kind: 'TURN_INSERT', cuttingData: [{ group: 'P', vcMPerMin: 200, feedPerRevMm: 0.25 }, { group: 'M', vcMPerMin: 120 }] },
      { kind: 'TURN_INSERT', cuttingData: [{ group: 'P', vcMPerMin: 240 }] },
      { kind: 'DRILL', cuttingData: [{ group: 'P', vcMPerMin: 80 }] },
    ])
    expect(c.turnVc).toBe(220)
    expect(c.roughFeed).toBe(0.25)
    expect(c.drillVc).toBe(80)
    expect(c.notes[0]).toContain('tapping, milling')
    expect(c.notes[0]).not.toContain('turning')
  })
})

describe('stock from the item', () => {
  const shaft = { turned: true, maxDia: 45, length: 60 }
  test('round bar and cut length give the stock diameter and the facing stock of each end', () => {
    expect(stockFor({ shape: 'ROUND_BAR', sizeMm: 50, widthMm: null, lengthMm: 64 }, shaft)).toMatchObject({ stockDia: 50, faceStock: 2 })
  })
  test('hex and square bar are roughed from the circle over their corners', () => {
    expect(stockFor({ shape: 'HEX_BAR', sizeMm: 41, widthMm: null, lengthMm: null }, shaft).stockDia).toBeCloseTo(47.343, 3)
    expect(stockFor({ shape: 'SQUARE_BAR', sizeMm: 40, widthMm: null, lengthMm: null }, shaft).stockDia).toBeCloseTo(56.569, 3)
  })
  test('a stock smaller than the model, or a short cut length, is refused in words', () => {
    const r = stockFor({ shape: 'ROUND_BAR', sizeMm: 40, widthMm: null, lengthMm: 55 }, shaft)
    expect(r.stockDia).toBeNull()
    expect(r.faceStock).toBeNull()
    expect(r.notes.join(' ')).toContain('smaller than the model')
    expect(r.notes.join(' ')).toContain('shorter than the model')
  })
  test('no stock entered: said, the model plus 3 mm is used', () => {
    expect(stockFor({ shape: null, sizeMm: null, widthMm: null, lengthMm: null }, shaft).notes[0]).toContain('no raw stock size')
  })
  test('a plate thicker than a block part is face milled from each side', () => {
    expect(stockFor({ shape: 'PLATE', sizeMm: 25, widthMm: 100, lengthMm: 150 }, { turned: false, maxDia: 0, length: 20 }).faceStock).toBe(2.5)
  })
})

describe('threads from the drawing', () => {
  test('callouts are read with pitch, tap drill and inside / outside', () => {
    expect(readThread('M20x1.5-6g')).toMatchObject({ major: 20, pitch: 1.5, tapDrill: 18.5, internal: false })
    expect(readThread('M8')).toMatchObject({ major: 8, pitch: 1.25, tapDrill: 6.8, internal: null })
    expect(readThread('4X M6 THRU 6H')).toMatchObject({ major: 6, pitch: 1, tapDrill: 5, internal: true })
    expect(readThread('1/2-13 UNC-2B')).toMatchObject({ major: 12.7, pitch: 1.954, internal: true })
    expect(readThread('G 1/2 BSP')).toBeNull()
  })

  test('an outside thread goes to the one turned diameter it fits (lathe)', () => {
    const part = findFeatures(readStepSolid(screw()))
    const r = threadsFor([{ balloonNo: '7', name: 'Thread', nominal: 'M24', tolerance: '6g', featureKind: 'EXTERNAL', quantity: 1 }], part, levelDiameters(part))
    expect(r.lathe).toEqual([{ dia: 24, major: 24, pitch: 3, internal: false }])
    expect(r.notes).toEqual([])
  })

  test('a tapped hole goes to the holes of its size (VMC), the closest kind first', () => {
    const part = findFeatures(readStepSolid(flange()))
    const r = threadsFor([{ balloonNo: '3', name: 'M8', nominal: null, tolerance: '6H', featureKind: 'INTERNAL', quantity: 2 }], part, levelDiameters(part))
    expect(r.taps).toEqual([{ holeDia: 8, name: 'M8x1.25', pitch: 1.25, drillDia: 6.8, major: 8 }])
    // The drawing says 2, the model has 4 holes of that size: said, not guessed
    expect(r.notes[0]).toContain('the drawing says 2, the model has 4')
  })

  test('a thread that fits nothing, or is not a metric / UN thread, is said and not cut', () => {
    const part = findFeatures(readStepSolid(screw()))
    const r = threadsFor([
      { balloonNo: '1', name: 'M30x2', nominal: null, tolerance: '6g', featureKind: 'EXTERNAL', quantity: 1 },
      { balloonNo: '2', name: 'G 1/4', nominal: null, tolerance: null, featureKind: 'INTERNAL', quantity: 1 },
    ], part, levelDiameters(part))
    expect(r.lathe).toEqual([])
    expect(r.notes).toHaveLength(2)
  })
})

describe('the control and limits of the machine type', () => {
  const lib = (over: Partial<CamMachineRow>): CamMachineRow => ({ machineType: 'VMC', control: 'FANUC', maxRpm: 8000, maxFeed: 10000, rapidRate: 30000, toolChangeSec: 4, rotary: 'NONE', ...over })
  test('CAM\'s machine library gives control, lowest spindle limit and motion limits', () => {
    const c = controlFor('VMC', 'VMC', [lib({ control: 'SIEMENS', maxRpm: 10000 }), lib({ control: 'SIEMENS', maxRpm: 8000, rapidRate: 24000 })], [])
    expect(c).toMatchObject({ mill: 'SIEMENS', controller: 'SIEMENS', maxRpm: 8000, limits: { rapidRate: 24000, toolChangeSec: 4 }, rotary: false })
    expect(c.notes).toEqual([])
  })
  test('the machine master\'s controller make is used when the library has none', () => {
    const c = controlFor('LATHE', 'TURNING_CENTER', [], [machine('TURNING_CENTER', { controllerMake: 'Fanuc 0i-TF', maxRpm: 3500 }), machine('TURNING_CENTER', { controllerMake: 'Fanuc 0i-TD', maxRpm: 4000 })])
    expect(c).toMatchObject({ lathe: 'FANUC', controller: 'FANUC', maxRpm: 3500, limits: null })
    expect(c.notes.join(' ')).toContain('not in CAM → Machines')
  })
  test('a Siemens lathe gets Fanuc ISO text and says so; Haas and Heidenhain mills get their own', () => {
    expect(controlFor('LATHE', 'LATHE', [], [machine('LATHE', { controllerMake: 'Sinumerik 828D', maxRpm: 3000 })]).notes[0]).toContain('Siemens lathe')
    expect(controlFor('VMC', 'VMC', [], [machine('VMC', { controllerMake: 'HAAS NGC', maxRpm: 8100 })])).toMatchObject({ mill: 'HAAS', controller: 'HAAS' })
    expect(controlFor('VMC', 'VMC', [], [machine('VMC', { controllerMake: 'Heidenhain TNC 640' })])).toMatchObject({ mill: 'HEIDENHAIN_ISO', controller: 'HEIDENHAIN' })
  })
  test('nothing known: the CAM screen\'s start (Fanuc lathe, Siemens VMC), an assumed spindle limit, all said', () => {
    const l = controlFor('LATHE', 'LATHE', [], []), v = controlFor('VMC', 'VMC', [], [])
    expect(l).toMatchObject({ lathe: 'FANUC', maxRpm: 2500 })
    expect(v).toMatchObject({ mill: 'SIEMENS', maxRpm: 6000, rotary: null })
    expect(l.notes.join(' ')).toContain('2500 rpm is assumed')
  })
  test('a 4th axis is read from the machine master\'s axis count', () => {
    expect(controlFor('VMC', 'VMC', [], [machine('VMC', { axes: 3 })]).rotary).toBe(false)
    expect(controlFor('VMC', 'VMC', [], [machine('VMC', { axes: 4 })]).rotary).toBe(true)
  })
})

describe('setup time', () => {
  test('the median of 5 or more recorded setups, else the allowance from the tools', () => {
    expect(setupMinutes('LATHE', 5, [40, 55, 35, 60, 50])).toEqual({ minutes: 50, source: 'RECORDED' })
    expect(setupMinutes('LATHE', 5, [40, 55])).toEqual({ minutes: 15 + 15 + 10, source: 'ALLOWANCE' })
    expect(setupMinutes('VMC', 4, [])).toEqual({ minutes: 20 + 12 + 10, source: 'ALLOWANCE' })
  })
})

describe('what each lathe setup makes', () => {
  test('straight runs of the finished profile are the diameters the setup turns', () => {
    expect(straightDiameters([[0, 30], [-20, 30], [-20, 50], [-35, 50], [-35.5, 49.8]])).toEqual([60, 100])
  })
  test('on a real part: end A turns the flange, end B the rest', () => {
    const part = findFeatures(readStepSolid(flange()))
    const settings: LatheSettings = {
      stockDia: null, stockPerSide: 2, preHoleDia: null, depthOfCut: 1, retract: 0.5, finishX: 0.5, finishZ: 0.15,
      roughFeed: 0.25, finishFeed: 0.12, cuttingSpeed: 150, maxRpm: 2000, maxSpeedCode: 'G50', home: 'G30', noseComp: true, programNo: 1000,
      tools: { roughOd: 'T0101', finishOd: 'T0202', roughBore: 'T0303', finishBore: 'T0404', grooveOd: 'T0505', grooveBore: 'T0606', threadOd: 'T0707', threadBore: 'T0808' },
      groove: { cut: true, width: 3, feed: 0.06, peck: 2, reach: 10 }, threads: [], threadSpeed: 80,
    }
    const [a, b] = lathePrograms(part, settings, { outer: new Map(), inner: new Map() }, 'FLANGE')
    const made = [...straightDiameters(a.finishOd), ...straightDiameters(b.finishOd)]
    for (const d of [60, 100, 50]) expect(made).toContain(d)
    expect([...straightDiameters(a.finishBore), ...straightDiameters(b.finishBore)]).toEqual(expect.arrayContaining([24, 36]))
  })
})

/* ── Joining the plan and CAM ─────────────────────────────────────────────────────────────────── */

const camStep = (kind: 'LATHE' | 'VMC', name: string, makes: Partial<CamStep['makes']>, machineType = kind === 'LATHE' ? 'TURNING_CENTER' : 'VMC'): CamStep => ({
  kind, key: name, radial: false, name, machineType,
  program: { ref: name, code: '%\nM30\n%', controller: 'FANUC', minutes: 4 },
  cycle: { programMin: 4, handlingMin: 0.5, totalMin: 4.5 },
  cutting: { vc: 180, feed: 0.28 }, tools: [], notes: [], setupTimeMin: 40,
  makes: { outside: [], bores: [], holes: [], threads: [], ...makes },
  setup: {} as CamStep['setup'],
})
const camPlan = (steps: CamStep[], vmcType: string | null = 'VMC'): CamPlan => ({
  revId: 'r', drawingNo: 'D-1', unitNote: '', steps, warnings: [], assumptions: [], types: { LATHE: 'TURNING_CENTER', VMC: vmcType }, radial: null,
})
const op = (sequence: number, operationName: string, machineType: string, dimensionIds: string[] = [], over: Partial<PlannedStep> = {}): PlannedStep => ({
  sequence, operationName, operationType: 'MACHINING', machineType, isExternal: false, dimensionIds,
  fixtureNote: null, qualityCheckType: 'FIRST_PIECE', inspectionFrequency: null, ...over,
})
const dim = (id: string, dimensionType: string, nominal: string | null, over: Partial<MergeDimension> = {}): MergeDimension => ({
  id, dimensionType, dimensionName: id, nominalValue: nominal, upperLimit: null, lowerLimit: null, featureKind: null, ...over,
})
const kindOf = (t: string) => camKindOfType(t)

describe('joining the AI plan with CAM\'s setups', () => {
  const cam = camPlan([
    camStep('LATHE', 'CNC turning – setup 1 (end A)', { outside: [60, 100] }),
    camStep('LATHE', 'CNC turning – setup 2 (end B)', { outside: [50], bores: [24] }),
    camStep('VMC', 'VMC – setup 1 (side A)', { holes: [8], threads: [{ major: 8, internal: true }] }),
  ])
  const plan = [
    op(10, 'Saw the bar', 'SAWING'),
    op(20, 'CNC turning end A', 'LATHE', ['d1', 'd2']),
    op(30, 'CNC turning end B', 'LATHE', ['d3']),
    op(40, 'Heat treatment', 'OTHER', [], { operationType: 'EXTERNAL', isExternal: true }),
    op(50, 'Cylindrical grinding', 'GRINDING', ['d4']),
    op(60, 'VMC drill and tap', 'VMC', ['d5']),
    op(70, 'Final inspection', 'INSPECTION', [], { operationType: 'INSPECTION' }),
  ]
  const dims = [
    dim('d1', 'DIAMETER', '50', { featureKind: 'EXTERNAL', upperLimit: '49.975', lowerLimit: '49.95' }),
    dim('d2', 'LENGTH', '60'),
    dim('d3', 'DIAMETER', '100'),
    dim('d4', 'DIAMETER', '60', { upperLimit: '60', lowerLimit: '59.981' }),
    dim('d5', 'THREAD', 'M8', { featureKind: 'INTERNAL' }),
    dim('d6', 'DIAMETER', '24', { featureKind: 'INTERNAL' }),
  ]
  const { operations, notes } = mergeCamSteps(plan, cam, kindOf, dims)

  test('saw, outside work, grinding and inspection stay; lathe and VMC steps become CAM\'s, in place', () => {
    expect(operations.map(o => o.operationName)).toEqual([
      'Saw the bar', 'CNC turning – setup 1 (end A)', 'CNC turning – setup 2 (end B)', 'Heat treatment', 'Cylindrical grinding', 'VMC – setup 1 (side A)', 'Final inspection',
    ])
    expect(operations.map(o => o.sequence)).toEqual([10, 20, 30, 40, 50, 60, 70])
    expect(operations[1]).toMatchObject({ machineType: 'LATHE', setupTimeMin: 40, cycleTimeMin: 4.5, cuttingSpeedMmin: 180, feedMmRev: 0.28 })
    expect('camProgram' in operations[1]).toBe(true)
    expect('camProgram' in operations[4]).toBe(false)
  })

  test('each diameter, bore and thread goes to the setup that makes it; the grinder keeps the size it finishes', () => {
    const of = (name: string) => operations.find(o => o.operationName === name)!.dimensionIds
    expect(of('CNC turning – setup 1 (end A)').sort()).toEqual(['d2', 'd3'])
    expect(of('CNC turning – setup 2 (end B)').sort()).toEqual(['d1', 'd6'])
    expect(of('Cylindrical grinding')).toEqual(['d4'])
    expect(of('VMC – setup 1 (side A)')).toEqual(['d5'])
    expect(notes.join(' ')).toContain('3 dimension(s) were given to the CAM setup')
    // The caller's plan is not changed
    expect(plan[1].dimensionIds).toEqual(['d1', 'd2'])
  })

  test('a plan step beyond CAM\'s setups is kept and said; a CAM setup the plan lacks is added after its kind', () => {
    const extra = mergeCamSteps([op(10, 'Turn A', 'LATHE'), op(20, 'Turn B', 'LATHE'), op(30, 'Hard turn after HT', 'LATHE'), op(40, 'Inspect', 'INSPECTION', [], { operationType: 'INSPECTION' })], cam, kindOf, [])
    expect(extra.operations.map(o => o.operationName)).toEqual(['CNC turning – setup 1 (end A)', 'CNC turning – setup 2 (end B)', 'Hard turn after HT', 'VMC – setup 1 (side A)', 'Inspect'])
    expect(extra.notes[0]).toContain('"Hard turn after HT" has no program from the 3D model')
    expect(extra.operations[3]).toMatchObject({ machineType: 'VMC' })
  })

  test('no lathe step planned: CAM\'s lathe setups go before the first VMC step', () => {
    const r = mergeCamSteps([op(10, 'Saw', 'SAWING'), op(20, 'VMC', 'VMC'), op(30, 'Inspect', 'INSPECTION', [], { operationType: 'INSPECTION' })], cam, kindOf, [])
    expect(r.operations.map(o => o.operationName)).toEqual(['Saw', 'CNC turning – setup 1 (end A)', 'CNC turning – setup 2 (end B)', 'VMC – setup 1 (side A)', 'Inspect'])
  })

  test('the shop has no machining-centre type: CAM\'s VMC setup is left out and said', () => {
    const r = mergeCamSteps([op(10, 'Turn A', 'LATHE'), op(20, 'Turn B', 'LATHE'), op(30, 'Radial drill', 'DRILLING')], camPlan(cam.steps, null), kindOf, [])
    expect(r.operations.map(o => o.operationName)).toEqual(['CNC turning – setup 1 (end A)', 'CNC turning – setup 2 (end B)', 'Radial drill'])
    expect(r.notes[0]).toContain('no machining-centre machine type')
  })

  test('a dimension the model does not show is left where the plan put it', () => {
    expect(makersOf(dim('x', 'LENGTH', '20'), cam.steps)).toEqual([])
    expect(makersOf(dim('x', 'DIAMETER', '70'), cam.steps)).toEqual([])
    expect(makersOf(dim('x', 'RADIUS', '30'), cam.steps)).toEqual([0])
  })

  test('the AI is told the numbered setups, their programs and what each makes; the engineer\'s instructions come first', () => {
    const text = camSummaryText(cam)
    expect(text).toContain('Without engineer instructions about the machining, plan one step per CAM setup')
    expect(text).toContain('The engineer\'s instructions about setups, machines and outside work come first')
    expect(text).toContain('- CAM setup 1 (program CNC turning – setup 1 (end A)): CNC turning – setup 1 (end A) on TURNING_CENTER')
    expect(text).toContain('turns Ø60, Ø100')
    expect(text).toContain('threads inside M8')
    expect(text).not.toContain('RADIAL HOLES')
  })
})
