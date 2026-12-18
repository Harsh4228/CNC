// What CAM needs that a 3D model does not carry: stock, cutting values, the control's words and the threads.
// Cutting values and control words are remembered in this browser; stock sizes and threads belong to one part.
// Threads are both the tapped holes and the diameters threaded on the lathe.

export interface CamTap { holeDia: number; name: string; pitch: number; drillDia: number }
/** A diameter that is a thread: `dia` as modelled, `major` the thread size */
export interface CamThread { dia: number; major: number; pitch: number; internal: boolean }
/** Parting off: the blade's offset is on its part side corner. Off until switched on. */
export interface CamPartOff {
  on: boolean; end: 'A' | 'B'; tool: string; width: number; reach: number; allowance: number; feed: number; slowFeed: number; slowRadius: number
  peck: number; retract: number; chamfer: number; catcherOut: string; catcherIn: string
}
/** Live tooling: every M-code is the machine builder's and must be entered by the person. Off until switched on. */
export interface CamLive {
  on: boolean; tool: string; drillDia: number | null; driveOn: string; driveOff: string; spindleOn: string; spindleOff: string
  cClamp: string; cUnclamp: string; rpm: number; feedRev: number; peck: number; cOffset: number; cReverse: boolean
  /** Axial holes: plain moves, or the Haas G83 live-tool cycle. */
  axialCycle?: 'MOVES' | 'G83'
}
/** Flats and slots with the C axis, listed by the person. Uses the M-codes of the live tooling settings. Off until switched on. */
export interface CamLiveMillItem { kind: 'FLAT' | 'SLOT'; end: 'A' | 'B'; c: number; z1: number; z2: number; floor: number; width: number }
export interface CamLiveMill { on: boolean; tool: string; dia: number; rpm: number; feed: number; plungeFeed: number; passDepth: number; reach: number; items: CamLiveMillItem[] }
/** Pockets wider than the tool, off the axis: Y axis moves or polar interpolation. Off until switched on. */
export interface CamFaceMillItem { face: 'END' | 'OD'; end: 'A' | 'B'; cx: number; cy: number; c: number; zc: number; length: number; width: number; depth: number }
export interface CamFaceMill {
  on: boolean; mode: 'Y_AXIS' | 'POLAR'; tool: string; dia: number; rpm: number; feed: number; plungeFeed: number; passDepth: number; stepover: number
  reach: number; yTravel: number; xBelow: number; polarXDiameter: boolean; items: CamFaceMillItem[]
}
/** Live tool rigid tapping with the machine's own words: nothing is guessed, every word is typed from the machine's manual. */
export interface CamLiveTapItem { face: 'AXIAL' | 'RADIAL'; end: 'A' | 'B'; c: number; radius: number; z: number; dia: number; pitch: number; depth: number }
export interface CamLiveTap {
  on: boolean; tool: string; rpm: number; feedMode: 'PER_REV' | 'PER_MIN'; spindleTap: string; rigidOn: string; rigidOff: string
  cycleAxial: string; cycleRadial: string; cancel: string; items: CamLiveTapItem[]
}
/** The controls the code can be made for. Haas, Mitsubishi and Heidenhain (ISO mode only) are made from the Fanuc text on the server (docs/cam.md, "Other controls"). */
export type CamDialect = 'FANUC' | 'SIEMENS' | 'HAAS' | 'MITSUBISHI' | 'HEIDENHAIN_ISO'
export type CamLatheControl = 'FANUC' | 'HAAS' | 'MITSUBISHI'
export const CAM_DIALECTS: { value: CamDialect; label: string }[] = [
  { value: 'SIEMENS', label: 'Siemens' }, { value: 'FANUC', label: 'Fanuc' }, { value: 'HAAS', label: 'Haas' },
  { value: 'MITSUBISHI', label: 'Mitsubishi' }, { value: 'HEIDENHAIN_ISO', label: 'Heidenhain (ISO mode, drilling only)' },
]
/** The extension of a downloaded file: Siemens .mpf, Heidenhain ISO .i (its file type), the rest .nc */
export const programExtension = (dialect: CamDialect, lathe = false): string => (lathe ? 'nc' : dialect === 'SIEMENS' ? 'mpf' : dialect === 'HEIDENHAIN_ISO' ? 'i' : 'nc')


/** Centre drill and drill on the turning centre line. Off until switched on. */
export interface CamDrill {
  centre: boolean; drill: boolean; tool: string; centreTool: string; dia: number | null; centreDia: number; centreDepth: number
  speed: number; feed: number; centreFeed: number; cycle: 'G74' | 'G83' | 'MOVES'; peck: number; retract: number
}
export interface CamFaceGroove {
  on: boolean; tool: string; width: number; minDia: number; maxDia: number; reach: number; feed: number; peck: number
  grooves: { end: 'A' | 'B'; dia: number; width: number; depth: number }[]
}
/** Bar feed after parting off: every M-code is the machine's. Off until switched on. */
export interface CamBarFeed {
  on: boolean; mode: 'FEEDER' | 'PULL'; feedCode: string; chuckOpen: string; chuckClose: string; stopTool: string; pullTool: string
  grabCode: string; releaseCode: string; pullFeed: number; maxAdvance: number; barLength: number; remnant: number
}
/** Sub-spindle transfer and end B in the sub-spindle: every word is the machine's. Off until switched on. */
export interface CamSubSpindle {
  on: boolean; axis: 'B' | 'V'; axisAtZ0: number; axisDir: 1 | -1; gripLength: number; gripMin: number; gripMax: number; approach: number; gripFeed: number
  workAxis: number; axisMin: number; axisMax: number; syncRpm: number; syncOn: string; syncOff: string; subChuckClose: string; subChuckOpen: string
  subStart: string; subStop: string; orientCode: string; cAngle: number | null; speedLimit: string
}
export interface CamProfileGroove { on: boolean; cornerR: number; tolerance: number }
export interface CamZeroEnd { from: 'FACE' | 'STOCK' | 'SHOULDER'; depth: number; word: 'NONE' | 'G54' | 'G55' | 'G56' | 'G57' | 'G58' | 'G59' | 'G50' }
export interface CamSettings {
  lathe: {
    stockDia: number | null; stockPerSide: number; preHoleDia: number | null
    depthOfCut: number; retract: number; finishX: number; finishZ: number; roughFeed: number; finishFeed: number
    cuttingSpeed: number; maxRpm: number; maxSpeedCode: 'G50' | 'G92'; home: 'G28' | 'G30'; noseComp: boolean; programNo: number
    /** Which control the lathe code is for; Fanuc if not set */
    controller?: CamLatheControl
    tools: { roughOd: string; finishOd: string; roughBore: string; finishBore: string; grooveOd: string; grooveBore: string; threadOd: string; threadBore: string }
    groove: { cut: boolean; width: number; feed: number; peck: number; reach: number }
    threads: CamThread[]
    threadSpeed: number
    partOff: CamPartOff
    live: CamLive
    liveMill: CamLiveMill
    faceMill: CamFaceMill
    liveTap: CamLiveTap
    barFeed: CamBarFeed
    subSpindle: CamSubSpindle
    drill: CamDrill
    faceGroove: CamFaceGroove
    profileGroove: CamProfileGroove
    zero: { A: CamZeroEnd; B: CamZeroEnd }
  }
  mill: {
    dialect: CamDialect; programNo: number; spot: boolean; drillSpeed: number; tapSpeed: number; safeZ: number; taps: CamTap[]
    endMills: number[]; stepDown: number; stepOver: number; millSpeed: number; feedPerTooth: number; flutes: number; allowance: number
    maxDrill: number; face: { on: boolean; dia: number; stock: number }; rotary: { offset: number; reverse: boolean }
  }
  useDrawingTolerance: boolean
  /** How the program text is written: the CAM module's own, or the shop's (post.ts on the server) */
  style?: 'DEFAULT' | 'SHOP' | 'FANUC_STD'
  /** Choices of "Fanuc standard (from public sources)" where the public sources differ; left out = the defaults */
  fanucStd?: CamFanucStd
}

export interface CamFanucStd { returnWord: 'G28' | 'G30'; endReturn: 'Z' | 'Z_THEN_XY'; cancelG49: boolean; keepStopBeforeEnd: boolean }
export const DEFAULT_FANUC_STD: CamFanucStd = { returnWord: 'G28', endReturn: 'Z_THEN_XY', cancelG49: true, keepStopBeforeEnd: false }

export const DEFAULT_CAM_SETTINGS: CamSettings = {
  lathe: {
    stockDia: null, stockPerSide: 3, preHoleDia: null,
    depthOfCut: 0.75, retract: 0.5, finishX: 0.5, finishZ: 0.15, roughFeed: 0.3, finishFeed: 0.12,
    cuttingSpeed: 150, maxRpm: 450, maxSpeedCode: 'G92', home: 'G30', noseComp: true, programNo: 1000,
    tools: { roughOd: 'T0101', finishOd: 'T0202', roughBore: 'T0303', finishBore: 'T0404', grooveOd: 'T0505', grooveBore: 'T0606', threadOd: 'T0707', threadBore: 'T0808' },
    groove: { cut: true, width: 3, feed: 0.06, peck: 2, reach: 10 },
    threads: [],
    threadSpeed: 80,
    partOff: { on: false, end: 'B', tool: 'T1010', width: 3, reach: 30, allowance: 0, feed: 0.08, slowFeed: 0.04, slowRadius: 4, peck: 0, retract: 0.5, chamfer: 0, catcherOut: '', catcherIn: '' },
    live: { on: false, tool: 'T1414', drillDia: null, driveOn: '', driveOff: '', spindleOn: '', spindleOff: '', cClamp: '', cUnclamp: '', rpm: 2000, feedRev: 0.05, peck: 0, cOffset: 0, cReverse: false },
    liveMill: { on: false, tool: 'T1515', dia: 8, rpm: 3000, feed: 200, plungeFeed: 60, passDepth: 1, reach: 10, items: [] },
    faceMill: { on: false, mode: 'Y_AXIS', tool: 'T1717', dia: 8, rpm: 3000, feed: 200, plungeFeed: 60, passDepth: 1, stepover: 4, reach: 10, yTravel: 50.8, xBelow: 0, polarXDiameter: true, items: [] },
    liveTap: { on: false, tool: 'T1616', rpm: 500, feedMode: 'PER_REV', spindleTap: '', rigidOn: '', rigidOff: '', cycleAxial: '', cycleRadial: '', cancel: '', items: [] },
    barFeed: { on: false, mode: 'FEEDER', feedCode: '', chuckOpen: '', chuckClose: '', stopTool: '', pullTool: '', grabCode: '', releaseCode: '', pullFeed: 1500, maxAdvance: 0, barLength: 3000, remnant: 150 },
    subSpindle: { on: false, axis: 'B', axisAtZ0: 0, axisDir: 1, gripLength: 15, gripMin: 0, gripMax: 0, approach: 20, gripFeed: 1000, workAxis: 0, axisMin: 0, axisMax: 0, syncRpm: 300, syncOn: '', syncOff: '', subChuckClose: '', subChuckOpen: '', subStart: '', subStop: '', orientCode: '', cAngle: null, speedLimit: '' },
    drill: { centre: false, drill: false, tool: 'T1111', centreTool: 'T1212', dia: null, centreDia: 4, centreDepth: 3, speed: 40, feed: 0.12, centreFeed: 0.05, cycle: 'G74', peck: 5, retract: 0.5 },
    faceGroove: { on: false, tool: 'T1313', width: 3, minDia: 30, maxDia: 120, reach: 10, feed: 0.05, peck: 2, grooves: [] },
    profileGroove: { on: false, cornerR: 0.2, tolerance: 0.1 },
    zero: { A: { from: 'FACE', depth: 0, word: 'NONE' }, B: { from: 'FACE', depth: 0, word: 'NONE' } },
  },
  mill: {
    dialect: 'SIEMENS', programNo: 2000, spot: true, drillSpeed: 25, tapSpeed: 8, safeZ: 50, taps: [],
    endMills: [20, 16, 12, 10, 8, 6, 4], stepDown: 2, stepOver: 0.5, millSpeed: 60, feedPerTooth: 0.03, flutes: 4, allowance: 0.3,
    maxDrill: 25, face: { on: false, dia: 63, stock: 1 }, rotary: { offset: 0, reverse: false },
  },
  useDrawingTolerance: true,
  style: 'DEFAULT',
}

const KEY = 'cam-settings'

export function loadCamSettings(): CamSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as CamSettings | null
    if (!saved) return DEFAULT_CAM_SETTINGS
    return {
      ...DEFAULT_CAM_SETTINGS, ...saved,
      lathe: {
        ...DEFAULT_CAM_SETTINGS.lathe, ...saved.lathe, stockDia: null, preHoleDia: null, threads: [],
        // Words added since the settings were saved keep their defaults
        tools: { ...DEFAULT_CAM_SETTINGS.lathe.tools, ...saved.lathe?.tools },
        groove: { ...DEFAULT_CAM_SETTINGS.lathe.groove, ...saved.lathe?.groove },
        partOff: { ...DEFAULT_CAM_SETTINGS.lathe.partOff, ...saved.lathe?.partOff },
        live: { ...DEFAULT_CAM_SETTINGS.lathe.live, ...saved.lathe?.live },
        liveMill: { ...DEFAULT_CAM_SETTINGS.lathe.liveMill, ...saved.lathe?.liveMill },
        faceMill: { ...DEFAULT_CAM_SETTINGS.lathe.faceMill, ...saved.lathe?.faceMill },
        liveTap: { ...DEFAULT_CAM_SETTINGS.lathe.liveTap, ...saved.lathe?.liveTap },
        barFeed: { ...DEFAULT_CAM_SETTINGS.lathe.barFeed, ...saved.lathe?.barFeed },
        subSpindle: { ...DEFAULT_CAM_SETTINGS.lathe.subSpindle, ...saved.lathe?.subSpindle },
        drill: { ...DEFAULT_CAM_SETTINGS.lathe.drill, ...saved.lathe?.drill },
        faceGroove: { ...DEFAULT_CAM_SETTINGS.lathe.faceGroove, ...saved.lathe?.faceGroove },
        profileGroove: { ...DEFAULT_CAM_SETTINGS.lathe.profileGroove, ...saved.lathe?.profileGroove },
        zero: { A: { ...DEFAULT_CAM_SETTINGS.lathe.zero.A, ...saved.lathe?.zero?.A }, B: { ...DEFAULT_CAM_SETTINGS.lathe.zero.B, ...saved.lathe?.zero?.B } },
      },
      mill: { ...DEFAULT_CAM_SETTINGS.mill, ...saved.mill, taps: [] },
    }
  } catch {
    return DEFAULT_CAM_SETTINGS
  }
}

export function saveCamSettings(settings: CamSettings) {
  try { localStorage.setItem(KEY, JSON.stringify(settings)) } catch { /* storage full or blocked: settings are not kept */ }
}

/** Common threads: pitch and tapping drill (mm) */
export const THREADS = [
  { name: 'M5x0.8', major: 5, pitch: 0.8, drill: 4.2 },
  { name: 'M6x1', major: 6, pitch: 1, drill: 5 },
  { name: 'M8x1.25', major: 8, pitch: 1.25, drill: 6.8 },
  { name: 'M10x1.5', major: 10, pitch: 1.5, drill: 8.5 },
  { name: 'M12x1.75', major: 12, pitch: 1.75, drill: 10.2 },
  { name: 'M14x2', major: 14, pitch: 2, drill: 12 },
  { name: 'M16x2', major: 16, pitch: 2, drill: 14 },
  { name: 'M20x2.5', major: 20, pitch: 2.5, drill: 17.5 },
  { name: '1/4-20 UNC', major: 6.35, pitch: 1.27, drill: 5.1 },
  { name: '5/16-18 UNC', major: 7.938, pitch: 1.411, drill: 6.5 },
  { name: '3/8-16 UNC', major: 9.525, pitch: 1.5875, drill: 8 },
  { name: '1/2-13 UNC', major: 12.7, pitch: 1.954, drill: 10.8 },
]

/** Threads a modelled hole could be: CAD draws a tapped hole at the drill size or at the thread size */
export const threadsFor = (holeDia: number) => THREADS.filter(t => Math.abs(t.drill - holeDia) <= 0.25 || Math.abs(t.major - holeDia) <= 0.1)
