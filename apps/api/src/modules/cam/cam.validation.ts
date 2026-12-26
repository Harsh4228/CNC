import { z } from 'zod'
import { TEMPLATE_OK, liveMillDefault, liveTapDefault } from './latheLive'
import { barFeedDefault, subSpindleDefault } from './latheSub'
import { faceMillDefault } from './latheFace'
import { STYLE_NAMES, MILL_DIALECTS, LATHE_CONTROLLERS } from './post'
import { fanucStdSchema } from './fanucStd'
import { hasMillOptions } from './millOptions'
import { MATERIAL_GROUPS } from './toolLibrary'
import { listQueryWith, optText, reqText, uuid, uuidParams } from '@/utils/validation'

export const modelParams = uuidParams('revId')
export const listQuery = listQueryWith({})

/** A new 3D model (multipart, with the file), optionally for an item. */
export const uploadSchema = z.object({
  drawingNo: reqText(100),
  title: optText(300),
  revision: z.string().trim().max(20).optional().transform(v => v || 'A'),
  itemId: z.preprocess(v => (v === '' ? undefined : v), uuid.optional()),
}).transform(v => ({ ...v, drawingType: 'MODEL_3D' as const }))

const between = (min: number, max: number) => z.number().min(min).max(max)
// These two go into the program text, so only the characters a tool word or a thread name needs
const toolWord = z.string().regex(/^T\d{1,4}$/, 'A tool word such as T0101')
const threadName = z.string().trim().min(1).max(30).regex(/^[A-Za-z0-9 ./-]+$/, 'Letters, digits, space . / - only')
// M-codes belong to the machine builder: only the shape of the word is checked here, never its meaning
const mCode = z.union([z.literal(''), z.string().regex(/^M\d{1,3}$/, 'An M-code such as M10')])
const partOffDefault = { on: false, end: 'B' as const, tool: 'T1010', width: 3, reach: 30, allowance: 0, feed: 0.08, slowFeed: 0.04, slowRadius: 4, peck: 0, retract: 0.5, chamfer: 0, catcherOut: '', catcherIn: '' }
const liveDefault = { on: false, tool: 'T1414', drillDia: null, driveOn: '', driveOff: '', spindleOn: '', spindleOff: '', cClamp: '', cUnclamp: '', rpm: 2000, feedRev: 0.05, peck: 0, cOffset: 0, cReverse: false }
// Centre drill / drill, face grooves, profile grooves and the work zero of the lathe: all off, and the zero on the finished face, until chosen
const drillDefault = { centre: false, drill: false, tool: 'T1111', centreTool: 'T1212', dia: null, centreDia: 4, centreDepth: 3, speed: 40, feed: 0.12, centreFeed: 0.05, cycle: 'G74' as const, peck: 5, retract: 0.5 }
const faceGrooveDefault = { on: false, tool: 'T1313', width: 3, minDia: 30, maxDia: 120, reach: 10, feed: 0.05, peck: 2, grooves: [] }
const profileGrooveDefault = { on: false, cornerR: 0.2, tolerance: 0.1 }
const zeroOne = z.object({ from: z.enum(['FACE', 'STOCK', 'SHOULDER']), depth: between(0, 2000), word: z.enum(['NONE', 'G54', 'G55', 'G56', 'G57', 'G58', 'G59', 'G50']) })
const zeroDefault = { A: { from: 'FACE' as const, depth: 0, word: 'NONE' as const }, B: { from: 'FACE' as const, depth: 0, word: 'NONE' as const } }
const gWord = z.union([z.literal(''), z.string().regex(/^G\d{1,3}(\.\d)?$/, 'A G-word such as G80')])
const cycleLine = z.union([z.literal(''), z.string().max(80).refine(v => TEMPLATE_OK.test(v.trim().toUpperCase()), 'A G-word then words such as Z{Z} R{R} F{F}; names we fill: X C Z R F S')])
const liveMillSchema = z.object({
  on: z.boolean(), tool: toolWord, dia: between(1, 50), rpm: between(100, 8000), feed: between(1, 5000), plungeFeed: between(1, 2000), passDepth: between(0.05, 20), reach: between(0.5, 60),
  items: z.array(z.object({ kind: z.enum(['FLAT', 'SLOT']), end: z.enum(['A', 'B']), c: between(0, 360), z1: between(0, 2000), z2: between(0, 2000), floor: between(0, 1000), width: between(0, 100) })).max(20),
})
const faceMillSchema = z.object({
  on: z.boolean(), mode: z.enum(['Y_AXIS', 'POLAR']), tool: toolWord, dia: between(1, 50), rpm: between(100, 8000), feed: between(1, 5000), plungeFeed: between(1, 2000),
  passDepth: between(0.05, 20), stepover: between(0.1, 50), reach: between(0.5, 60), yTravel: between(1, 500), xBelow: between(0, 500), polarXDiameter: z.boolean(),
  items: z.array(z.object({
    face: z.enum(['END', 'OD']), end: z.enum(['A', 'B']), cx: between(-1000, 1000), cy: between(-1000, 1000), c: between(0, 360), zc: between(0, 2000),
    length: between(1, 1000), width: between(1, 1000), depth: between(0.3, 1000),
  })).max(20),
})
const liveTapSchema = z.object({
  on: z.boolean(), tool: toolWord, rpm: between(20, 4000), feedMode: z.enum(['PER_REV', 'PER_MIN']), spindleTap: mCode, rigidOn: mCode, rigidOff: mCode,
  cycleAxial: cycleLine, cycleRadial: cycleLine, cancel: gWord,
  items: z.array(z.object({ face: z.enum(['AXIAL', 'RADIAL']), end: z.enum(['A', 'B']), c: between(0, 360), radius: between(0, 1000), z: between(0, 2000), dia: between(1.5, 60), pitch: between(0.2, 6), depth: between(0.5, 200) })).max(20),
})
const tWordOrEmpty = z.union([z.literal(''), toolWord])
const barFeedSchema = z.object({
  on: z.boolean(), mode: z.enum(['FEEDER', 'PULL']), feedCode: mCode, chuckOpen: mCode, chuckClose: mCode, stopTool: tWordOrEmpty, pullTool: tWordOrEmpty, grabCode: mCode, releaseCode: mCode,
  pullFeed: between(10, 20000), maxAdvance: between(0, 5000), barLength: between(0, 20000), remnant: between(0, 5000),
})
const subSpindleSchema = z.object({
  on: z.boolean(), axis: z.enum(['B', 'V']), axisAtZ0: between(-10000, 10000), axisDir: z.union([z.literal(1), z.literal(-1)]), gripLength: between(0, 500), gripMin: between(0, 1000), gripMax: between(0, 1000),
  approach: between(0, 1000), gripFeed: between(10, 20000), workAxis: between(-10000, 10000), axisMin: between(-10000, 10000), axisMax: between(-10000, 10000), syncRpm: between(0, 8000),
  syncOn: mCode, syncOff: mCode, subChuckClose: mCode, subChuckOpen: mCode, subStart: mCode, subStop: mCode, orientCode: mCode, cAngle: between(0, 360).nullable(),
  speedLimit: z.union([z.literal(''), z.string().max(60).refine(v => TEMPLATE_OK.test(v.trim().toUpperCase()), 'A G-word then S{S}, for example G50 S{S}')]),
})
const programNo = z.number().int().min(1).max(9990)

export const generateSchema = z.object({
  lathe: z.object({
    stockDia: between(1, 5000).nullable(),
    stockPerSide: between(0, 50),
    /** Stock on each end face when it is not the stock on the diameter (from the item's cut length); left out = stockPerSide */
    faceStock: between(0, 50).nullable().optional(),
    preHoleDia: between(1, 5000).nullable(),
    depthOfCut: between(0.1, 10),
    retract: between(0.1, 5),
    finishX: between(0, 3),
    finishZ: between(0, 2),
    roughFeed: between(0.01, 2),
    finishFeed: between(0.01, 2),
    cuttingSpeed: between(10, 1000),
    maxRpm: z.number().int().min(50).max(10_000),
    maxSpeedCode: z.enum(['G50', 'G92']),
    home: z.enum(['G28', 'G30']),
    /** The control the lathe code is made for (post.ts / dialects.ts): Fanuc unless chosen */
    controller: z.enum(LATHE_CONTROLLERS).optional(),
    noseComp: z.boolean(),
    programNo,
    tools: z.object({
      roughOd: toolWord, finishOd: toolWord, roughBore: toolWord, finishBore: toolWord,
      grooveOd: toolWord, grooveBore: toolWord, threadOd: toolWord, threadBore: toolWord,
    }),
    groove: z.object({ cut: z.boolean(), width: between(1, 20), feed: between(0.02, 0.5), peck: between(0.3, 10), reach: between(1, 60) }),
    threads: z.array(z.object({ dia: between(3, 5000), major: between(3, 5000), pitch: between(0.35, 8), internal: z.boolean() })).max(10),
    threadSpeed: between(10, 300),
    partOff: z.object({
      on: z.boolean(), end: z.enum(['A', 'B']), tool: toolWord, width: between(0.8, 10), reach: between(2, 200), allowance: between(0, 5),
      feed: between(0.01, 0.5), slowFeed: between(0.005, 0.5), slowRadius: between(0, 20), peck: between(0, 20), retract: between(0.1, 5), chamfer: between(0, 5),
      catcherOut: mCode, catcherIn: mCode,
    }).default(partOffDefault),
    live: z.object({
      on: z.boolean(), tool: toolWord, drillDia: between(0.5, 50).nullable(), driveOn: mCode, driveOff: mCode, spindleOn: mCode, spindleOff: mCode, cClamp: mCode, cUnclamp: mCode,
      rpm: between(100, 8000), feedRev: between(0.005, 0.5), peck: between(0, 20), cOffset: between(-360, 360), cReverse: z.boolean(),
      axialCycle: z.enum(['MOVES', 'G83']).optional(),
    }).default(liveDefault),
    liveMill: liveMillSchema.default(liveMillDefault),
    faceMill: faceMillSchema.default(faceMillDefault),
    liveTap: liveTapSchema.default(liveTapDefault),
    barFeed: barFeedSchema.default(barFeedDefault),
    subSpindle: subSpindleSchema.default(subSpindleDefault),
    drill: z.object({
      centre: z.boolean(), drill: z.boolean(), tool: toolWord, centreTool: toolWord, dia: between(1, 200).nullable(), centreDia: between(0.5, 30), centreDepth: between(0.5, 30),
      speed: between(10, 200), feed: between(0.02, 1), centreFeed: between(0.01, 0.5), cycle: z.enum(['G74', 'G83', 'MOVES']), peck: between(0, 50), retract: between(0.1, 5),
    }).default(drillDefault),
    faceGroove: z.object({
      on: z.boolean(), tool: toolWord, width: between(1, 20), minDia: between(5, 2000), maxDia: between(5, 2000), reach: between(1, 60), feed: between(0.02, 0.5), peck: between(0.3, 20),
      grooves: z.array(z.object({ end: z.enum(['A', 'B']), dia: between(5, 2000), width: between(1, 40), depth: between(0.2, 60) })).max(10),
    }).default(faceGrooveDefault),
    profileGroove: z.object({ on: z.boolean(), cornerR: between(0, 5), tolerance: between(0.01, 1) }).default(profileGrooveDefault),
    zero: z.object({ A: zeroOne, B: zeroOne }).default(zeroDefault),
  }),
  mill: z.object({
    dialect: z.enum(MILL_DIALECTS),
    workOffset: z.number().int().min(54).max(59).optional(),
    programNo,
    spot: z.boolean(),
    drillSpeed: between(5, 300),
    tapSpeed: between(1, 50),
    safeZ: between(5, 500),
    taps: z.array(z.object({ holeDia: between(0.5, 200), name: threadName, pitch: between(0.2, 8), drillDia: between(0.5, 200) })).max(50),
    endMills: z.array(between(1, 100)).max(20),
    stepDown: between(0.1, 20),
    stepOver: between(0.1, 0.8),
    millSpeed: between(10, 500),
    feedPerTooth: between(0.005, 0.5),
    flutes: z.number().int().min(2).max(8),
    allowance: between(0, 2),
    maxDrill: between(5, 100),
    face: z.object({ on: z.boolean(), dia: between(10, 400), stock: between(0, 20) }),
    rotary: z.object({ offset: between(-360, 360), reverse: z.boolean() }),
  }),
  useDrawingTolerance: z.boolean(),
  /** How the program text is written: the CAM module's own, or the shop's (post.ts) */
  style: z.enum(STYLE_NAMES).optional(),
  /** Choices of the style "Fanuc standard (from public sources)" where the sources differ (fanucStd.ts); left out = the defaults */
  fanucStd: fanucStdSchema.partial().optional(),
})
export type GenerateInput = z.infer<typeof generateSchema>

/** Lathe by hand: the settings, and per end the steps to make, in order, with their own tool or speed */
const latheStepList = z.array(z.object({ key: z.string().regex(/^[A-Z_]+( \d{1,2})?$/), tool: toolWord.optional(), speed: between(10, 3000).optional() })).max(30)
export const latheHandSchema = generateSchema.extend({ plan: z.object({ A: latheStepList.optional(), B: latheStepList.optional() }) })
export type LatheHandInput = z.infer<typeof latheHandSchema>

/** Where X0 Y0 Z0 is on one side: the part axis, a corner of the block, the centre of a hole, or a point; Z0 as a height from the outer face (0 or negative) */
const zeroChoice = z.object({
  xy: z.discriminatedUnion('from', [
    z.object({ from: z.literal('AXIS') }),
    z.object({ from: z.literal('CORNER'), corner: z.enum(['XMIN_YMIN', 'XMAX_YMIN', 'XMIN_YMAX', 'XMAX_YMAX']) }),
    z.object({ from: z.literal('HOLE'), hole: z.string().regex(/^H\d{1,4}$/) }),
    z.object({ from: z.literal('POINT'), x: between(-5000, 5000), y: between(-5000, 5000) }),
  ]).optional(),
  z: between(-2000, 0).optional(),
})

/** Planar contour, boundary face milling and flat-floor cleanup (planar.ts): one object so the other operations stay as they are */
const planarSchema = z.object({
  edgeSide: z.enum(['INSIDE', 'OUTSIDE']).optional(),
  wallStock: between(0, 10).optional(),
  floorStock: between(0, 10).optional(),
  finishPass: z.boolean().optional(),
  cutDepth: between(0.1, 500).optional(),
  margin: between(0, 100).optional(),
  cornerRound: between(0.1, 50).optional(),
  lead: z.enum(['NONE', 'ARC', 'LINE']).optional(),
  leadSize: between(0.2, 50).optional(),
  pattern: z.enum(['ZIG', 'ZIGZAG', 'OFFSET']).optional(),
  boundary: z.array(z.tuple([between(-5000, 5000), between(-5000, 5000)])).min(3).max(60).optional(),
  overrun: between(0, 100).optional(),
  engage: between(0.2, 50).optional(),
  retract: between(1, 200).optional(),
  clearance: between(2, 1000).optional(),
})

/** T-slot and dovetail (undercut.ts): the typed slot and the cutter's neck, head and length */
const undercutSchema = z.object({
  axis: z.enum(['X', 'Y']),
  across: between(-5000, 5000),
  from: between(-5000, 5000),
  to: between(-5000, 5000),
  entry: z.enum(['OPEN_END', 'RELIEF']),
  throatWidth: between(0.5, 200),
  depth: between(1, 500),
  headWidth: between(1, 400).optional(),
  throatDepth: between(0.5, 500).optional(),
  angle: between(5, 75).optional(),
  neckDia: between(0.3, 300),
  headThick: between(0.3, 200),
  neckLength: between(0.5, 500),
  flankAngle: between(1, 80).optional(),
})

/** 4th-axis wrapping (wrap.ts): text or a path drawn flat and wrapped round a cylinder */
const wrapSchema = z.object({
  axis: z.enum(['A', 'B']),
  diameter: between(6, 1000),
  depth: between(0.02, 50),
  startAngle: between(-360, 360),
  startAlong: between(-5000, 5000),
  // Only characters of the stroke font
  text: z.string().trim().max(40).regex(/^[A-Za-z0-9 ./:-]*$/, 'Letters, digits, space and - . / : only').optional(),
  height: between(1, 200).optional(),
  textAngle: between(-360, 360).optional(),
  path: z.array(z.tuple([between(-20000, 20000), between(-5000, 5000)])).min(2).max(200).optional(),
  closed: z.boolean().optional(),
})

/** Programming by hand: the operations in the order they are to be cut. */
export const manualSchema = z.object({
  style: z.enum(STYLE_NAMES).optional(),
  fanucStd: fanucStdSchema.partial().optional(),
  mill: generateSchema.shape.mill.extend({
    /** Conventional milling of pocket and contour loops (left out: climb) */
    conventional: z.boolean().optional(),
    /** Deepest hole for the deep-hole drill, in diameters: a plain drill, and one with coolant through it */
    deepDrill: z.object({ maxRatio: between(1, 100), maxRatioCoolant: between(1, 100) }).optional(),
    /** Gun drill limits: smallest and biggest diameter (mm), deepest hole in diameters. Shop settings, not published limits. */
    gunDrill: z.object({ minDia: between(0.5, 100), maxDia: between(0.5, 100), maxRatio: between(5, 300) }).refine(g => g.minDia < g.maxDia, 'The smallest gun drill must be smaller than the biggest').optional(),
    /** Safe height above Z0 and milling direction for each side (A / B) */
    safeBy: z.object({ A: between(5, 500).optional(), B: between(5, 500).optional() }).optional(),
    directionBy: z.object({ A: z.enum(['CLIMB', 'CONVENTIONAL']).optional(), B: z.enum(['CLIMB', 'CONVENTIONAL']).optional() }).optional(),
    /** The machine's limits, for the cycle time: highest cutting feed and rapid rate (mm/min), one tool change (seconds) */
    machine: z.object({ maxFeed: between(10, 100_000), rapidRate: between(100, 200_000), toolChangeSec: between(0, 600) }).optional(),
    /** The chosen machine's rotary axes (machine library): wrapping is refused when its axis is not there, or when no machine was chosen */
    machineRotary: z.enum(['NONE', 'A', 'B', 'AB']).optional(),
  }),
  /** Life of the library tool in each tool pocket, in cutting minutes, and minutes it has already cut (from the tool library) */
  toolLife: z.record(z.string().regex(/^\d{1,2}$/), z.object({ lifeMin: between(1, 100_000).nullable(), usedMin: between(0, 100_000).optional() })).optional(),
  zero: z.object({ A: zeroChoice.optional(), B: zeroChoice.optional() }).optional(),
  operations: z.array(z.object({
    kind: z.enum(['FACE', 'MILL', 'SPOT', 'DRILL', 'TAP', 'REAM', 'BORE', 'CSINK', 'CHAMFER', 'THREAD_MILL', 'DEEP_DRILL', 'REST', 'ENGRAVE', 'BACK_BORE', 'GUN_DRILL', 'PLAN_CONTOUR', 'PLAN_FACE', 'FLOOR_CLEAN', 'T_SLOT', 'DOVETAIL', 'WRAP_TEXT', 'WRAP_PATH']),
    features: z.array(z.string().regex(/^[HPE]\d{1,4}$/)).max(300),
    toolNo: z.number().int().min(1).max(99),
    // 0.1 mm: the tip of an engraving tool
    toolDia: between(0.1, 400).optional(),
    rpm: z.number().int().min(10).max(20_000).optional(),
    feed: between(1, 20_000).optional(),
    stepDown: between(0.1, 20).optional(),
    peck: between(0.2, 100).optional(),
    dwell: between(0, 10).optional(),
    shift: between(0, 5).optional(),
    csDia: between(1, 100).optional(),
    leftHand: z.boolean().optional(),
    chamfer: between(0.1, 20).optional(),
    walls: z.boolean().optional(),
    thread: z.object({ name: threadName, pitch: between(0.2, 8) }).optional(),
    side: z.enum(['A', 'B']).optional(),
    stock: between(0, 20).optional(),
    majorDia: between(1, 200).optional(),
    threadDepth: between(0.2, 500).optional(),
    external: z.boolean().optional(),
    at: z.array(z.tuple([between(-5000, 5000), between(-5000, 5000)])).max(50).optional(),
    conventionalThread: z.boolean().optional(),
    cutLength: between(1, 500).optional(),
    chipBreak: z.boolean().optional(),
    retract: between(0.1, 20).optional(),
    coolantThrough: z.boolean().optional(),
    bigDia: between(1, 400).optional(),
    // Goes into the program text as a comment only, and only characters of the stroke font
    text: z.string().trim().max(40).regex(/^[A-Za-z0-9 ./:-]*$/, 'Letters, digits, space and - . / : only').optional(),
    height: between(1, 200).optional(),
    depth: between(0.02, 3).optional(),
    x: between(-5000, 5000).optional(),
    y: between(-5000, 5000).optional(),
    angle: between(-360, 360).optional(),
    // Milling options (millOptions.ts): all off when left out
    entry: z.enum(['RAMP', 'HELIX']).optional(),
    helixDia: between(0.5, 200).optional(),
    helixAngle: between(1, 10).optional(),
    lead: z.enum(['NONE', 'ARC', 'LINE']).optional(),
    leadSize: between(0.2, 50).optional(),
    comp: z.boolean().optional(),
    compNo: z.number().int().min(1).max(200).optional(),
    compArc: z.boolean().optional(),
    compArcAngle: between(10, 180).optional(),
    compClear: between(0, 20).optional(),
    trochoidal: z.boolean().optional(),
    preDia: between(1, 400).optional(),
    planar: planarSchema.optional(),
    undercut: undercutSchema.optional(),
    wrap: wrapSchema.optional(),
    transform: z.object({
      pattern: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('LINEAR'), count: z.number().int().min(2).max(50), dx: between(-5000, 5000), dy: between(-5000, 5000) }),
        z.object({ kind: z.literal('CIRCULAR'), count: z.number().int().min(2).max(100), step: between(-360, 360), cx: between(-5000, 5000).optional(), cy: between(-5000, 5000).optional() }),
      ]).optional(),
      mirror: z.enum(['X', 'Y', 'XY']).optional(),
      rotate: z.object({ angle: between(-360, 360), cx: between(-5000, 5000).optional(), cy: between(-5000, 5000).optional() }).optional(),
      scale: z.object({ factor: between(0.25, 4), cx: between(-5000, 5000).optional(), cy: between(-5000, 5000).optional() }).optional(),
    }).optional(),
    order: z.enum(['PICKED', 'NEAREST']).optional(),
    /** Kept in the list but left out of the program (switched off) */
    suppressed: z.boolean().optional(),
  }).refine(o => (o.kind !== 'MILL' && o.kind !== 'FACE') || o.toolDia, 'Give the cutter diameter')
    .refine(o => o.kind !== 'TAP' || o.thread, 'Choose the thread')
    .refine(o => o.kind !== 'THREAD_MILL' || (o.thread && o.majorDia && o.toolDia), 'Give the thread, its diameter and the thread mill diameter')
    .refine(o => o.kind !== 'BACK_BORE' || (o.toolDia && o.preDia), 'Give the boring bar diameter and the diameter of the hole already there')
    .refine(o => o.kind !== 'REST' || o.toolDia, 'Give the diameter of the smaller cutter')
    .refine(o => o.kind !== 'ENGRAVE' || (o.text && o.height && o.depth && o.toolDia), 'Give the text, letter height, depth and tool tip diameter')
    .refine(o => o.kind !== 'FACE' || o.side, 'Choose the side to face')
    .refine(o => !['PLAN_CONTOUR', 'PLAN_FACE', 'FLOOR_CLEAN'].includes(o.kind) || o.toolDia, 'Give the cutter diameter')
    .refine(o => o.kind !== 'PLAN_CONTOUR' || (o.side && o.features.length), 'Choose the side and at least one edge')
    .refine(o => o.kind !== 'PLAN_FACE' || (o.stock && o.stock > 0), 'Give how much to take off the face')
    .refine(o => o.kind !== 'FLOOR_CLEAN' || (o.planar?.floorStock && o.planar.floorStock > 0), 'Give the floor stock the roughing left')
    .refine(o => !['PLAN_CONTOUR', 'PLAN_FACE', 'FLOOR_CLEAN'].includes(o.kind) || (!o.transform && o.order !== 'NEAREST'), 'Pattern, mirror, rotate, scale and nearest-first order are not made for planar operations: a free edge is a wall of the model, and a copy would cut where the model has no wall')
    .refine(o => ['PLAN_CONTOUR', 'PLAN_FACE'].includes(o.kind) || !o.features.some(id => id.startsWith('E')), 'Edges are chosen for planar contours and boundary faces only')
    .refine(o => !['T_SLOT', 'DOVETAIL'].includes(o.kind) || (o.undercut && o.toolDia && o.side && !o.features.length), 'Give the side, the slot, the cutter head diameter and its neck sizes. No hole or pocket is picked for a slot')
    .refine(o => o.kind !== 'T_SLOT' || (o.undercut?.headWidth && o.undercut.throatDepth), 'A T-slot needs the head width and the throat depth')
    .refine(o => o.kind !== 'DOVETAIL' || (o.undercut?.angle && o.undercut.flankAngle), 'A dovetail needs the wall angle and the cutter flank angle')
    .refine(o => !['WRAP_TEXT', 'WRAP_PATH'].includes(o.kind) || (o.wrap && o.toolDia && !o.features.length), 'Give the cylinder diameter, the depth, the tool diameter and the text or path. No hole or pocket is picked for a wrap')
    .refine(o => o.kind !== 'WRAP_TEXT' || (o.wrap?.text && o.wrap.height), 'Give the text and the letter height')
    .refine(o => o.kind !== 'WRAP_PATH' || (o.wrap?.path && o.wrap.path.length >= 2), 'Give at least two points of the path')
    .refine(o => !['T_SLOT', 'DOVETAIL', 'WRAP_TEXT', 'WRAP_PATH'].includes(o.kind) || (!o.transform && o.order !== 'NEAREST'), 'Pattern, mirror and nearest-first order are not made for slots and wrapping')
    .refine(o => o.kind === 'MILL' || !hasMillOptions(o), 'Helical entry, lead-in / lead-out, compensation and trochoidal paths belong to milling only')
    .refine(o => !o.comp || o.lead !== 'ARC' || !!o.compArc, 'Cutter compensation must start on a straight move: choose a line lead-in, switch on the arc approach (arc cut with compensation off), or turn compensation off')
    .refine(o => !o.compArc || (!!o.comp && o.lead === 'ARC'), 'The arc approach needs cutter compensation on and "Tangent arc" as the lead-in')).min(1).max(60),
})
export type ManualInput = z.infer<typeof manualSchema>

/** Propose operations from the model's holes and pockets and the tool library (proposeOps.ts); changes nothing */
export const proposeSchema = z.object({
  materialGroup: z.enum(MATERIAL_GROUPS),
  /** H0, P1 ... left out or empty: every hole and pocket */
  features: z.array(z.string().regex(/^[HP]\d{1,4}$/)).max(300).optional(),
  /** A drawing note per hole, e.g. "M8x1.25", "H7", "C0.5" */
  callouts: z.record(z.string().regex(/^H\d{1,4}$/), z.string().trim().max(60)).optional(),
  reservedToolNos: z.array(z.number().int().min(1).max(99)).max(99).optional(),
  edgeBreakMm: between(0, 5).optional(),
  machineMaxRpm: z.number().int().min(100).max(100_000).optional(),
})
export type ProposeInput = z.infer<typeof proposeSchema>

export const routeSchema = z.object({
  steps: z.array(z.object({
    /** An existing step gets the new time; without it a new step is added */
    stepId: uuid.optional(),
    operationId: uuid.optional(),
    machineType: z.string().trim().max(30).nullable().optional(),
    cycleTimeMin: between(0, 100_000),
    notes: z.string().trim().max(2000).optional(),
  }).refine(s => s.stepId || s.operationId, 'Choose an operation for the new step')).min(1).max(10),
})
export type RouteInput = z.infer<typeof routeSchema>
