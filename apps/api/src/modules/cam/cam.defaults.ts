// The CAM settings the Routing planner uses when nobody has opened CAM to choose them: the same starting values the
// CAM screen offers (apps/web/src/lib/camSettings.ts). Threads and taps are the engineer's choice and start empty.
import { generateSchema, type GenerateInput } from './cam.validation'
import { liveMillDefault, liveTapDefault } from './latheLive'
import { barFeedDefault, subSpindleDefault } from './latheSub'
import { faceMillDefault } from './latheFace'

export const defaultGenerateInput = (): GenerateInput => generateSchema.parse({
  lathe: {
    stockDia: null, stockPerSide: 3, preHoleDia: null,
    depthOfCut: 0.75, retract: 0.5, finishX: 0.5, finishZ: 0.15, roughFeed: 0.3, finishFeed: 0.12,
    cuttingSpeed: 150, maxRpm: 450, maxSpeedCode: 'G92', home: 'G30', noseComp: true, programNo: 1000,
    tools: { roughOd: 'T0101', finishOd: 'T0202', roughBore: 'T0303', finishBore: 'T0404', grooveOd: 'T0505', grooveBore: 'T0606', threadOd: 'T0707', threadBore: 'T0808' },
    groove: { cut: true, width: 3, feed: 0.06, peck: 2, reach: 10 },
    threads: [],
    threadSpeed: 80,
    // Both off: nothing changes for a shop that does not switch them on. M-codes are the machine's, left empty on purpose.
    partOff: { on: false, end: 'B', tool: 'T1010', width: 3, reach: 30, allowance: 0, feed: 0.08, slowFeed: 0.04, slowRadius: 4, peck: 0, retract: 0.5, chamfer: 0, catcherOut: '', catcherIn: '' },
    live: { on: false, tool: 'T1414', drillDia: null, driveOn: '', driveOff: '', spindleOn: '', spindleOff: '', cClamp: '', cUnclamp: '', rpm: 2000, feedRev: 0.05, peck: 0, cOffset: 0, cReverse: false },
    liveMill: liveMillDefault,
    faceMill: faceMillDefault,
    liveTap: liveTapDefault,
    barFeed: barFeedDefault,
    subSpindle: subSpindleDefault,
  },
  mill: {
    dialect: 'SIEMENS', programNo: 2000, spot: true, drillSpeed: 25, tapSpeed: 8, safeZ: 50, taps: [],
    endMills: [20, 16, 12, 10, 8, 6, 4], stepDown: 2, stepOver: 0.5, millSpeed: 60, feedPerTooth: 0.03, flutes: 4, allowance: 0.3,
    maxDrill: 25, face: { on: false, dia: 63, stock: 1 }, rotary: { offset: 0, reverse: false },
  },
  useDrawingTolerance: true,
})
