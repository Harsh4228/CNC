// Re-planning with the engineer's instructions: the setups, machines, outside work, times, cutting data, tools and
// dimensions they ask for survive the join with CAM's setups (camMerge.ts) and the cutting data reaches the program
// (routeShop.ts). Pure: no database, no AI.
import { describe, expect, test } from 'bun:test'
import { applyCuttingOverride, camKindOfType, cuttingFor, cuttingOverrideFor } from '@/modules/cam/routeShop'
import { millTools, type CamPlan, type CamStep } from '@/modules/cam/cam.plan'
import {
  camSummaryText, choicesDiffer, choicesFromOps, choicesFromPlan, markEngineerValues, mergeCamSteps, remapCamSetups, toolSize,
  withMasterTools, type PlannedStep,
} from '@/modules/engineering/flow/camMerge'
import { previousPlanText } from '@/modules/engineering/flow/planning'

const camStep = (kind: 'LATHE' | 'VMC', key: string, name: string, over: Partial<CamStep> = {}): CamStep => ({
  kind, key, radial: false, name, machineType: kind === 'LATHE' ? 'TURNING_CENTER' : 'VMC',
  program: { ref: `D-1-${key}`, code: '%\nM30\n%', controller: 'FANUC', minutes: 4 },
  cycle: { programMin: 4, handlingMin: 0.5, totalMin: 4.5 },
  cutting: kind === 'LATHE' ? { vc: 180, feed: 0.28 } : { vc: 120, feed: 0.05 }, tools: [], notes: ['Program note.'], setupTimeMin: 40,
  makes: { outside: [], bores: [], holes: [], threads: [] },
  setup: {} as CamStep['setup'],
  ...over,
})
const plan = (steps: CamStep[], radial: CamPlan['radial'] = null): CamPlan => ({
  revId: 'r', drawingNo: 'D-1', unitNote: '', steps, warnings: [], assumptions: [], types: { LATHE: 'TURNING_CENTER', VMC: 'VMC' }, radial,
})
const op = (sequence: number, operationName: string, machineType: string, over: Partial<PlannedStep> = {}): PlannedStep => ({
  sequence, operationName, operationType: 'MACHINING', machineType, isExternal: false, dimensionIds: [],
  fixtureNote: null, qualityCheckType: 'FIRST_PIECE', inspectionFrequency: null, ...over,
})
const kindOf = (t: string) => camKindOfType(t)

const cam = plan([
  camStep('LATHE', 'T1', 'CNC turning – setup 1 (end A)', { makes: { outside: [60], bores: [], holes: [], threads: [] } }),
  camStep('LATHE', 'T2', 'CNC turning – setup 2 (end B)', { makes: { outside: [50], bores: [24], holes: [], threads: [] } }),
  camStep('VMC', 'VA', 'VMC – setup 1 (side A)', { makes: { outside: [], bores: [], holes: [6.8], threads: [{ major: 8, internal: true }] } }),
])

describe('the setups the engineer asks for', () => {
  test('VMC drilling sent to a vendor and turning in one setup: CAM\'s other setups are not put back', () => {
    const r = mergeCamSteps([
      op(10, 'Saw', 'SAWING'),
      op(20, 'Turn complete with part-off', 'TURNING_CENTER', { camSetup: 1 }),
      op(30, 'VMC drilling and tapping', 'VMC', { operationType: 'EXTERNAL', isExternal: true, vendorCode: 'VMI', camSetup: 3 }),
      op(40, 'Final inspection', 'INSPECTION', { operationType: 'INSPECTION' }),
    ], cam, kindOf, [], { leftOut: [{ setup: 2, reason: 'turned complete in one setup with part-off, as the engineer asked' }] })
    expect(r.operations.map(o => o.operationName)).toEqual(['Saw', 'Turn complete with part-off', 'VMC drilling and tapping', 'Final inspection'])
    expect(r.operations[1]).toMatchObject({ camProgram: { ref: 'D-1-T1' } })
    expect('camProgram' in r.operations[2]).toBe(false)
    const said = r.notes.join(' ')
    expect(said).toContain('CAM setup 2 "CNC turning – setup 2 (end B)" is not in the plan: turned complete in one setup with part-off')
    expect(said).toContain('CAM setup 3 "VMC – setup 1 (side A)" is not in the plan: its work is done in step "VMC drilling and tapping" (outside, VMI)')
    expect(said).toContain('turns Ø50; bores Ø24')
    expect(said).not.toContain('no reason was given')
  })

  test('a setup left out without a reason is put back, and the engineer is told how to keep it out', () => {
    const r = mergeCamSteps([op(10, 'Turn A', 'TURNING_CENTER', { camSetup: 1 }), op(20, 'Turn B', 'TURNING_CENTER', { camSetup: 2 })], cam, kindOf, [])
    expect(r.operations.map(o => o.operationName)).toEqual(['Turn A', 'Turn B', 'VMC – setup 1 (side A)'])
    expect(r.notes.join(' ')).toContain('CAM setup 3 "VMC – setup 1 (side A)" was not in the plan and no reason was given, so it was added')
  })

  test('each step runs the setup it names, in the plan\'s order, and keeps the plan\'s name and operation entry', () => {
    const r = mergeCamSteps([
      op(10, 'Turn end B first', 'TURNING_CENTER', { camSetup: 2, existingOperationCode: 'OP-TURN' }),
      op(20, 'Turn end A', 'TURNING_CENTER', { camSetup: 1 }),
      op(30, 'Drill and tap', 'VMC', { camSetup: 3 }),
    ], cam, kindOf, [])
    expect(r.operations.map(o => [o.operationName, 'camProgram' in o ? o.camProgram.ref : null])).toEqual([
      ['Turn end B first', 'D-1-T2'], ['Turn end A', 'D-1-T1'], ['Drill and tap', 'D-1-VA'],
    ])
    expect(r.operations[0]).toMatchObject({ existingOperationCode: 'OP-TURN' })
  })

  test('a step matched by order (no number) takes CAM\'s name: the plan\'s may describe other cuts', () => {
    const r = mergeCamSteps([op(10, 'Turn OD and thread', 'TURNING_CENTER', { existingOperationCode: 'OP-TURN' })], cam, kindOf, [])
    expect(r.operations[0]).toMatchObject({ operationName: 'CNC turning – setup 1 (end A)', existingOperationCode: null })
  })

  test('a number of the wrong kind, or named twice, is matched by order and said', () => {
    const r = mergeCamSteps([
      op(10, 'Turn A', 'TURNING_CENTER', { camSetup: 3 }),
      op(20, 'Turn B', 'TURNING_CENTER', { camSetup: 2 }),
      op(30, 'Turn C', 'TURNING_CENTER', { camSetup: 2 }),
      op(40, 'Drill', 'VMC', { camSetup: 9 }),
    ], cam, kindOf, [])
    expect(r.operations.map(o => ('camProgram' in o ? o.camProgram.ref : o.operationName))).toEqual(['D-1-T1', 'D-1-T2', 'Turn C', 'D-1-VA'])
    const said = r.notes.join(' ')
    expect(said).toContain('"Turn A" is a lathe step, but CAM setup 3 "VMC – setup 1 (side A)" is a VMC setup')
    expect(said).toContain('CAM setup 2 "CNC turning – setup 2 (end B)" was named for two steps')
    expect(said).toContain('"Drill" names CAM setup 9, but CAM made 3')
    expect(said).toContain('Step "Turn C" has no program from the 3D model')
  })

  test('a radial-hole clamping the plan did not name goes next to the other radial clamping', () => {
    const sides = plan([
      camStep('LATHE', 'T1', 'CNC turning – setup 1 (end A)'),
      camStep('VMC', 'C1', 'VMC – setup 1 (radial 0 deg)', { radial: true }),
      camStep('VMC', 'C2', 'VMC – setup 2 (radial 90 deg)', { radial: true }),
    ], { holes: 2, method: 'SIDE_CLAMPINGS' })
    const r = mergeCamSteps([
      op(10, 'Turn', 'TURNING_CENTER', { camSetup: 1 }),
      op(20, 'Radial holes', 'VMC', { camSetup: 2 }),
      op(30, 'Inspect', 'INSPECTION', { operationType: 'INSPECTION' }),
    ], sides, kindOf, [])
    expect(r.operations.map(o => o.operationName)).toEqual(['Turn', 'Radial holes', 'VMC – setup 2 (radial 90 deg)', 'Inspect'])
    expect(r.notes.join(' ')).toContain('added next to the plan\'s other radial-hole clamping')
  })
})

describe('the values the engineer gives', () => {
  test('setup and cycle time given are kept over the program\'s and said; others come from the program', () => {
    const r = mergeCamSteps([
      op(10, 'Turn A', 'TURNING_CENTER', { camSetup: 1, setupTimeMin: 25, cycleTimeMin: 6, fromInstructions: ['SETUP_TIME', 'CYCLE_TIME'] }),
      op(20, 'Turn B', 'TURNING_CENTER', { camSetup: 2, setupTimeMin: 25, cycleTimeMin: 6 }),
    ], cam, kindOf, [], { leftOut: [{ setup: 3, reason: 'drilled at the vendor' }] })
    expect(r.operations[0]).toMatchObject({ setupTimeMin: 25, cycleTimeMin: 6, fromInstructions: ['SETUP_TIME', 'CYCLE_TIME'] })
    expect(r.operations[1]).toMatchObject({ setupTimeMin: 40, cycleTimeMin: 4.5, fromInstructions: [] })
    expect(r.notes.join(' ')).toContain('"Turn A": setup time 25 min as the engineer gave it (the estimate for this program: 40 min)')
    expect((r.operations[0] as { reasoning: string }).reasoning).toContain('Kept from the engineer')
  })

  test('the operator\'s instructions, fixture, coolant and finish stay; CAM\'s program notes are added', () => {
    const r = mergeCamSteps([op(10, 'Turn A', 'TURNING_CENTER', {
      camSetup: 1, workInstructions: '1. Hold in soft jaws on Ø62.\n2. Check Ø60 with the snap gauge.', fixtureNote: 'Soft jaws SJ-62', coolantType: 'Soluble oil', surfaceFinishRa: 1.6,
    })], cam, kindOf, [], { leftOut: [{ setup: 2, reason: 'one setup' }, { setup: 3, reason: 'outside' }] })
    expect(r.operations[0]).toMatchObject({ fixtureNote: 'Soft jaws SJ-62', coolantType: 'Soluble oil', surfaceFinishRa: 1.6 })
    expect((r.operations[0] as { workInstructions: string }).workInstructions).toBe('1. Hold in soft jaws on Ø62.\n2. Check Ø60 with the snap gauge.\n\nFrom the program (CAM, 3D model):\nProgram note.')
  })

  test('a dimension the engineer placed is not moved to the setup that makes it', () => {
    const dims = [
      { id: 'd1', dimensionType: 'DIAMETER', dimensionName: 'Ø60', nominalValue: '60', upperLimit: null, lowerLimit: null, featureKind: 'EXTERNAL' },
      { id: 'd2', dimensionType: 'DIAMETER', dimensionName: 'Ø50', nominalValue: '50', upperLimit: null, lowerLimit: null, featureKind: 'EXTERNAL' },
    ]
    const r = mergeCamSteps([
      op(10, 'Turn A', 'TURNING_CENTER', { camSetup: 1, dimensionIds: ['d2'] }),
      op(20, 'Turn B', 'TURNING_CENTER', { camSetup: 2, dimensionIds: ['d1'] }),
    ], cam, kindOf, dims, { leftOut: [{ setup: 3, reason: 'outside' }], fixed: new Set(['d1']) })
    expect(r.operations[0].dimensionIds).toEqual([])
    expect(r.operations[1].dimensionIds.sort()).toEqual(['d1', 'd2'])
  })
})

describe('the tools of the shop\'s tool master', () => {
  test('sizes are read from tool names and specifications', () => {
    expect(toolSize('DRILL', 'Drill 6.8')).toBe(6.8)
    expect(toolSize('DRILL', 'Twist drill Ø6,8 HSS-Co')).toBe(6.8)
    expect(toolSize('DRILL', 'Carbide drill 5xD D8.5')).toBe(8.5)
    expect(toolSize('END_MILL', 'End mill 10 4F carbide')).toBe(10)
    expect(toolSize('TAP', 'Tap m8x1.25')).toBe(8)
    expect(toolSize('TAP', 'Machine tap M10 x 1.5')).toBe(10)
  })

  test('CAM\'s tools carry the master code, insert and life the plan chose for the same tool', () => {
    const camTools = millTools(['T1 SPOT DRILL', 'T2 DRILL 6.8', 'T3 TAP M8X1.25'])
    const out = withMasterTools(camTools, [
      { name: 'Twist drill Ø10', toolType: 'DRILL', existingToolCode: 'DR-10' },
      { name: 'Twist drill Ø6.8', toolType: 'DRILL', existingToolCode: 'DR-6.8', expectedLifePieces: 400 },
      { name: 'Machine tap M8x1.25', toolType: 'TAP', existingToolCode: 'TAP-M8', specification: 'Spiral flute HSSE' },
    ])
    expect(out.map(t => [t.name, t.existingToolCode])).toEqual([['Spot drill', null], ['Drill 6.8', 'DR-6.8'], ['Tap m8x1.25', 'TAP-M8']])
    expect(out[1]).toMatchObject({ position: 'T2', expectedLifePieces: 400 })
    expect(out[2]).toMatchObject({ specification: 'Spiral flute HSSE' })
  })

  test('lathe tools of one type pair up in turret order; a plan tool without a master code carries nothing', () => {
    const camTools = [
      { position: 'T0101', existingToolCode: null, existingInsertCode: null, name: 'Rough od (T0101)', toolType: 'TURNING_INSERT' as const, specification: null, insertGrade: null, quantity: 1 as const, expectedLifePieces: null, cuttingSpeedMmin: 180, feedMmRev: 0.28 },
      { position: 'T0202', existingToolCode: null, existingInsertCode: null, name: 'Finish od (T0202)', toolType: 'TURNING_INSERT' as const, specification: null, insertGrade: null, quantity: 1 as const, expectedLifePieces: null, cuttingSpeedMmin: 180, feedMmRev: 0.28 },
    ]
    const out = withMasterTools(camTools, [
      { name: 'CNMG 120408 roughing', toolType: 'TURNING_INSERT', existingToolCode: 'PCLNR-2525', existingInsertCode: 'CNMG120408', insertGrade: 'P25' },
      { name: 'VNMG 160404 finishing', toolType: 'TURNING_INSERT', existingToolCode: null, existingInsertCode: null },
    ])
    expect(out[0]).toMatchObject({ existingToolCode: 'PCLNR-2525', existingInsertCode: 'CNMG120408', insertGrade: 'P25', name: 'Rough od (T0101)' })
    expect(out[1].existingToolCode).toBeNull()
  })
})

describe('cutting data the engineer gives reaches the program', () => {
  test('a lathe step gives speed and feed; a VMC step the speed of its drills, taps and mills', () => {
    expect(cuttingOverrideFor('LATHE', { cuttingSpeedMmin: 150, feedMmRev: 0.2 })).toEqual({ turnVc: 150, roughFeed: 0.2 })
    expect(cuttingOverrideFor('VMC', {
      cuttingSpeedMmin: 90,
      tools: [{ toolType: 'CENTER_DRILL', cuttingSpeedMmin: 30 }, { toolType: 'DRILL', cuttingSpeedMmin: 25 }, { toolType: 'TAP', cuttingSpeedMmin: 8 }],
    })).toEqual({ drillVc: 25, tapVc: 8 })
    expect(cuttingOverrideFor('LATHE', { cuttingSpeedMmin: null, feedMmRev: 0 })).toEqual({})
  })

  test('the shop\'s data with the given values in place; a value no program takes is said and not used', () => {
    const shop = cuttingFor('P')
    const r = applyCuttingOverride(shop, { turnVc: 150, roughFeed: 0.05, tapVc: 80 }, 'as the engineer asked')
    expect(r.cutting).toMatchObject({ turnVc: 150, roughFeed: 0.05, tapVc: shop.tapVc })
    expect(r.cutting.finishFeed).toBeLessThanOrEqual(0.05)
    expect(r.notes[0]).toBe('Turning speed 150 m/min, rough turning feed 0.05 mm/rev as the engineer asked, instead of the shop\'s data.')
    expect(r.notes[1]).toContain('The tapping speed 80 m/min as the engineer asked is outside what a program takes (1–50 m/min)')
  })
})

describe('what the routing asks of CAM, and planning again', () => {
  test('a plan being improved keeps its machine types, its radial-hole method and the cutting data the engineer gave', () => {
    const c = choicesFromPlan([
      { sequence: 1, machineType: 'SAWING' },
      { sequence: 2, machineType: 'VTL', camProgramRef: 'D-1-T1', fromInstructions: ['CUTTING_DATA'], cuttingSpeedMmin: 140, feedMmRev: 0.25 },
      { sequence: 3, machineType: 'VMC', camProgramRef: 'D-1-VR' },
      { sequence: 4, machineType: 'VMC', isExternal: true },
    ], kindOf)
    expect(c).toEqual({ types: { LATHE: 'VTL', VMC: 'VMC' }, radial: 'ROTARY', cutting: { LATHE: { turnVc: 140, roughFeed: 0.25 } } })
    expect(choicesFromPlan([{ sequence: 1, machineType: 'VMC', camProgramRef: 'D-1-C2' }], kindOf).radial).toBe('SIDE_CLAMPINGS')
  })

  test('the AI\'s plan asks for another type, the other radial method or given cutting data: CAM is made again', () => {
    const ops = [
      op(10, 'Turn', 'VTL', { camSetup: 1, fromInstructions: ['CUTTING_DATA'], cuttingSpeedMmin: 120 }),
      op(20, 'Drill', 'VMC', { camSetup: 3 }),
    ]
    const want = choicesFromOps(ops, cam, kindOf, null)
    expect(want).toEqual({ types: { LATHE: 'VTL', VMC: 'VMC' }, radial: null, cutting: { LATHE: { turnVc: 120 } } })
    expect(choicesDiffer(cam, want, {})).toBe(true)
    const same = choicesFromOps([op(10, 'Turn', 'TURNING_CENTER', { camSetup: 1 })], cam, kindOf, null)
    expect(choicesDiffer(cam, same, {})).toBe(false)
    expect(choicesDiffer(plan(cam.steps, { holes: 2, method: 'ROTARY' }), { ...same, radial: 'SIDE_CLAMPINGS' }, {})).toBe(true)
  })

  test('the AI\'s numbers move onto the new run: the same setup by its key, a radial setup to the new radial ones', () => {
    const rotary = plan([camStep('LATHE', 'T1', 'Turn A'), camStep('VMC', 'VA', 'Side A'), camStep('VMC', 'VR', '4th axis', { radial: true })], { holes: 2, method: 'ROTARY' })
    const clampings = plan([camStep('LATHE', 'T1', 'Turn A'), camStep('VMC', 'VA', 'Side A'), camStep('VMC', 'C1', 'Radial 0', { radial: true }), camStep('VMC', 'C2', 'Radial 90', { radial: true })], { holes: 2, method: 'SIDE_CLAMPINGS' })
    const r = remapCamSetups([op(10, 'Turn', 'TURNING_CENTER', { camSetup: 1 }), op(20, 'Radial', 'VMC', { camSetup: 3 }), op(30, 'Saw', 'SAWING')], [{ setup: 2, reason: 'outside' }], rotary, clampings)
    expect(r.ops.map(o => o.camSetup)).toEqual([1, 3, undefined])
    expect(r.leftOut).toEqual([{ setup: 2, reason: 'outside' }])
    const back = remapCamSetups([op(10, 'Turn', 'TURNING_CENTER', { camSetup: 1 })], [{ setup: 3, reason: 'radial drill' }], rotary, clampings)
    expect(back.leftOut).toEqual([{ setup: 3, reason: 'radial drill' }, { setup: 4, reason: 'radial drill' }])
  })

  test('times and lathe cutting data a person changed on the plan are marked as theirs', () => {
    const marked = markEngineerValues([
      { sequence: 1, camProgramRef: 'D-1-T1', setupTimeMin: 40, cycleTimeMin: 4.5, cuttingSpeedMmin: 180, feedMmRev: 0.28 },
      { sequence: 2, camProgramRef: 'D-1-T2', setupTimeMin: 60, cycleTimeMin: 4.5, cuttingSpeedMmin: 150, feedMmRev: 0.28 },
      { sequence: 3, camProgramRef: null, setupTimeMin: 99 },
    ], cam)
    expect(marked[0].fromInstructions).toBeUndefined()
    expect(marked[1].fromInstructions?.sort()).toEqual(['CUTTING_DATA', 'SETUP_TIME'])
    expect(marked[2].fromInstructions).toBeUndefined()
  })

  test('the earlier plan tells the AI which program each step runs and what the engineer set', () => {
    const text = previousPlanText([{
      sequence: 20, operationName: 'Turn A', machineType: 'TURNING_CENTER', camProgramRef: 'D-1-T1', setupTimeMin: 25, cycleTimeMin: 4.5,
      cuttingSpeedMmin: 150, feedMmRev: 0.2, fromInstructions: ['SETUP_TIME', 'CUTTING_DATA'],
    }])
    expect(text).toBe('- Step 20: Turn A [TURNING_CENTER]; runs CAM program D-1-T1; setup 25 min, cycle 4.5 min; cutting Vc 150 m/min, feed 0.2 mm/rev; set by the engineer: setup time, cutting data; no drawing dimensions')
  })

  test('the AI is told how the radial holes are made and the other way, to use only when the engineer asks', () => {
    const text = camSummaryText(plan(cam.steps, { holes: 4, method: 'SIDE_CLAMPINGS' }))
    expect(text).toContain('RADIAL HOLES: 4 radial hole(s), made in 3-axis side clampings')
    expect(text).toContain('set radialHoles to ROTARY only when the engineer asks for that')
    expect(text).toContain('- CAM setup 3 (program D-1-VA): VMC – setup 1 (side A) on VMC')
  })
})
