// API calls: CAM (machining code from STEP models). Import from '@/lib/api', not from this file.
import api, { NO_RETRY } from './client'
import type { CamMaterialGroup } from './camTools'
import type { CamSettings } from '../camSettings'
import type { CamEditsDoc, CamEditsView, CamModelEdits } from './camEdits'

export interface CamModelRow {
  revId: string; drawingNo: string; title: string | null; revision: string; createdAt: string; itemCode: string | null; itemName: string | null
}
export interface CamRouteStep {
  id: string; sequence: number; operationName: string | null; operationType: string | null; machineType: string | null
  cycleTimeMin: string | null; workType: string | null; isExternal: boolean | null
}
export interface CamModel {
  model: { revId: string; revision: string; drawingNo: string; title: string | null; itemId: string | null; itemCode: string | null; itemName: string | null }
  route: CamRouteStep[]
}
export interface CamHole {
  dia: number; x: number; y: number; top: number; bottom: number; through: boolean; flat: boolean
  side: 'A' | 'B' | 'R'; angle: number | null; note: string | null
}
export interface CamStep { key: string; title: string; kind: 'TURN' | 'THREAD' | 'LIVE' | 'DRILL'; tool: string; minutes: number }
/** Lathe by hand: per end the steps to make, in order */
export type CamStepPlan = Partial<Record<'A' | 'B', { key: string; tool?: string; speed?: number }[]>>
export interface CamSetup {
  end: 'A' | 'B'; steps: CamStep[]; code: string; minutes: number; stockR: number; faceStock: number; preHoleR: number
  model: [number, number][]; rough: [number, number, number, number][]; finishOd: [number, number][]; finishBore: [number, number][]
  grooves: [number, number, number, number][]; threads: [number, number, number, number][]
  notes: string[]; deviation: number
}
export interface CamDiameter { dia: number; internal: boolean; length: number }
export interface CamDrillProgram {
  side: 'A' | 'B' | 'R'; code: string; minutes: number; holes: number; tools: string[]; notes: string[]
  /** Pocket outlines and the cutter's path, to draw */
  outlines: [number, number][][]; paths: [number, number][][]
}
export interface CamResult {
  part: { turned: boolean; length: number; maxDia: number; holes: CamHole[]; pockets: number; warnings: string[]; unitNote: string; diameters: CamDiameter[] }
  setups: CamSetup[]
  drill: CamDrillProgram[]
  tolerance: {
    drawing: string
    /** from: the drawing's tolerance, or the one on the 3D model (STEP AP242 PMI) where the drawing gives none */
    matched: { dia: number; aim: number; balloonNo: string | null; name: string; bore: boolean; from: 'DRAWING' | 'MODEL' }[]
    unmatched: { dia: number; bore: boolean }[]
    /** Where the drawing and the model's PMI disagree */
    notes: string[]
  } | null
}
export type Point3 = [number, number, number]
export interface CamFace {
  kind: 'PLANE' | 'CYL' | 'CONE' | 'TORUS' | 'SPHERE' | 'NURBS'
  o: Point3; d: Point3; R: number; r2: number; semi: number; same: boolean
  loops: Point3[][]
  /** Free-form (B-spline) faces only: triangles made on the server (nine numbers each), or why it could not be trimmed */
  tris?: number[]
  refused?: string
}
export interface CamDimension {
  balloonNo: string | null; name: string; type: string; nominal: string | null; upper: string | null; lower: string | null
}
/** The part's machining frame in the model's coordinates */
export interface CamFrame { turned: boolean; o: [number, number, number]; d: [number, number, number]; u: [number, number, number]; v: [number, number, number]; zMin: number; zMax: number }
/** One body of an assembly file: a part or a loose surface body, with its box in the assembly frame (mm) */
export interface CamOccurrence {
  id: string; name: string; /** Product names from the top assembly down */ path: string[]
  kind: 'SOLID' | 'SURFACE'; faces: number; size: Point3; min: Point3; max: Point3
}
export interface CamAssembly {
  occurrences: CamOccurrence[]
  tree: { id: string; name: string; parent: string | null; xf: number[] | null }[]
  /** The body read as the part, and the ones read as fixtures */
  chosen: string; fixtures: string[]
}
/** The part and fixtures saved for a revision (null part: the largest body) */
export interface CamAssemblyChoice { occurrence: string | null; fixtures: string[] }
export interface CamAssemblyInfo { format: 'STEP' | 'IGES' | 'PARASOLID'; assembly: CamAssembly | null; saved: CamAssemblyChoice | null; part: { faces: number; note: string } }
export interface CamShape { /** Faces of the bodies marked as fixtures (assembly files), drawn apart from the part */ fixtureFaces?: CamFace[]; assembly?: CamAssembly | null; faces: CamFace[]; frame: CamFrame; freeform: number; unitNote: string; drawing: string | null; dimensions: CamDimension[]; features: CamFeature[]; edits?: CamEditsView }
/** A hole or pocket that can be picked on the model, with the faces that belong to it. `added`: made in the model editor, not in the model file */
export interface CamFeature { id: string; kind: 'HOLE' | 'POCKET' | 'EDGE'; side: 'A' | 'B'; label: string; dia: number | null; faces: number[]; added?: true }
export type CamManualKind = 'FACE' | 'MILL' | 'SPOT' | 'DRILL' | 'TAP' | 'REAM' | 'BORE' | 'CSINK' | 'CHAMFER'
/** Thread milling, deep-hole drilling, rest milling of corners, engraving (cam/extra.ts on the server) */
export type CamExtraKind = 'THREAD_MILL' | 'DEEP_DRILL' | 'REST' | 'ENGRAVE' | 'BACK_BORE' | 'GUN_DRILL'
/** Planar contour along a free edge, face milling inside a boundary, flat-floor cleanup (cam/planar.ts on the server) */
export type CamPlanarKind = 'PLAN_CONTOUR' | 'PLAN_FACE' | 'FLOOR_CLEAN'
/** T-slot and dovetail slots typed by hand, and 4th-axis wrapping round a cylinder (cam/undercut.ts, cam/wrap.ts on the server) */
export type CamUndercutKind = 'T_SLOT' | 'DOVETAIL'
export type CamWrapKind = 'WRAP_TEXT' | 'WRAP_PATH'
export interface CamUndercutParams {
  axis: 'X' | 'Y'; across: number; from: number; to: number; entry: 'OPEN_END' | 'RELIEF'
  throatWidth: number; depth: number; headWidth?: number; throatDepth?: number; angle?: number
  neckDia: number; headThick: number; neckLength: number; flankAngle?: number
}
export interface CamWrapParams {
  axis: 'A' | 'B'; diameter: number; depth: number; startAngle: number; startAlong: number
  text?: string; height?: number; textAngle?: number; path?: [number, number][]; closed?: boolean
}
export interface CamPlanarParams {
  edgeSide?: 'INSIDE' | 'OUTSIDE'; wallStock?: number; floorStock?: number; finishPass?: boolean; cutDepth?: number; margin?: number; cornerRound?: number
  lead?: 'NONE' | 'ARC' | 'LINE'; leadSize?: number; pattern?: 'ZIG' | 'ZIGZAG' | 'OFFSET'; boundary?: [number, number][]; overrun?: number
  engage?: number; retract?: number; clearance?: number
}
/** Copies of the chosen features (pattern, mirror about the X or Y of the work zero) and the order they are cut in */
export interface CamTransform {
  pattern?: { kind: 'LINEAR'; count: number; dx: number; dy: number } | { kind: 'CIRCULAR'; count: number; step: number; cx?: number; cy?: number }
  mirror?: 'X' | 'Y' | 'XY'
  /** A turned copy about (cx, cy), and / or a resized copy: they ADD places, the model's own feature stays */
  rotate?: { angle: number; cx?: number; cy?: number }
  scale?: { factor: number; cx?: number; cy?: number }
}
/** Safe height and milling direction per side, the machine's limits, the gun drill limits */
export interface CamHandMore {
  gunDrill?: { minDia: number; maxDia: number; maxRatio: number }
  safeBy?: { A?: number; B?: number }
  directionBy?: { A?: 'CLIMB' | 'CONVENTIONAL'; B?: 'CLIMB' | 'CONVENTIONAL' }
  machine?: { maxFeed: number; rapidRate: number; toolChangeSec: number }
  /** Rotary axes of the machine chosen from the library: wrapping is refused without it */
  machineRotary?: 'NONE' | 'A' | 'B' | 'AB'
}
export interface CamToolUse { toolNo: number; cutMin: number; lifeMin: number | null; usedMin: number; level: 'ok' | 'near' | 'over' | 'unknown'; text: string }
export interface CamHandTime { cutMin: number; rapidMin: number; changeMin: number; dwellMin: number; totalMin: number; changes: number; unread: number; estimateMin: number }
export interface CamManualOperation {
  kind: CamManualKind | CamExtraKind | CamPlanarKind | CamUndercutKind | CamWrapKind; features: string[]; toolNo: number; toolDia?: number; rpm?: number; feed?: number
  thread?: { name: string; pitch: number }; side?: 'A' | 'B'; stock?: number
  peck?: number; dwell?: number; shift?: number; csDia?: number; leftHand?: boolean; chamfer?: number; walls?: boolean
  majorDia?: number; threadDepth?: number; external?: boolean; at?: [number, number][]; conventionalThread?: boolean; cutLength?: number
  chipBreak?: boolean; retract?: number; coolantThrough?: boolean; bigDia?: number
  text?: string; height?: number; depth?: number; x?: number; y?: number; angle?: number
  /** Milling options (all off when left out): helical entry, lead-in / lead-out, cutter compensation G41 / G42, trochoidal slots */
  entry?: 'RAMP' | 'HELIX'; helixDia?: number; helixAngle?: number
  lead?: 'NONE' | 'ARC' | 'LINE'; leadSize?: number
  comp?: boolean; compNo?: number; compArc?: boolean; compArcAngle?: number; compClear?: number; trochoidal?: boolean
  planar?: CamPlanarParams
  undercut?: CamUndercutParams
  wrap?: CamWrapParams
  stepDown?: number
  preDia?: number; transform?: CamTransform; order?: 'PICKED' | 'NEAREST'
  /** Switched off: kept in the list but left out of the program */
  suppressed?: boolean
}
/** An operation proposed from the model's holes and pockets and the tool library, with the reason and the library tool chosen */
export interface CamProposedOperation { op: CamManualOperation; why: string; tool: { id: string; code: string; name: string }; warnings: string[] }
export interface CamProposal { operations: CamProposedOperation[]; notes: { feature?: string; level: 'refused' | 'info'; text: string }[]; libraryTools: number }
/** Where X0 Y0 Z0 is on one side; left out it is the part axis and the outer face. z is the height of Z0 from the outer face (0 or negative) */
export interface CamZeroChoice {
  xy?: { from: 'AXIS' } | { from: 'CORNER'; corner: 'XMIN_YMIN' | 'XMAX_YMIN' | 'XMIN_YMAX' | 'XMAX_YMAX' } | { from: 'HOLE'; hole: string } | { from: 'POINT'; x: number; y: number }
  z?: number
}
export type CamZero = { A?: CamZeroChoice; B?: CamZeroChoice }
/** Side R: a 4th-axis (wrapped) program */
export type CamManualProgram = Omit<CamDrillProgram, 'side' | 'holes'> & { side: 'A' | 'B' | 'R'; time?: CamHandTime }
export interface CamManualResult { programs: CamManualProgram[]; toolUse?: CamToolUse[] }
export interface CamRouteChange {
  steps: { stepId?: string; operationId?: string; machineType?: string | null; cycleTimeMin: number; notes?: string }[]
}

export type DfmSeverity = 'info' | 'warn' | 'risk'
export interface DfmFinding { severity: DfmSeverity; rule: string; where: string; message: string; suggestion: string; why: string; source: string; balloon?: string | null }
export interface DfmReportData {
  findings: DfmFinding[]; drawing: string | null; turned: boolean
  summary: { setups: number; directions: string[]; difficulty: 1 | 2 | 3 | 4 | 5; specialTools: string[]; counts: Record<DfmSeverity, number> }
}

/** What a programmer has done so far on a part, kept on the server: one per item (see the API's camDraft.service.ts) */
export interface CamDraftState { operations: CamManualOperation[]; zero?: CamZero; offset?: number; conventional?: boolean }
export interface CamDraft {
  id: string
  /** OPEN = made on the item's model; BLANK = no model yet (notes and setup only) */
  mode: 'OPEN' | 'BLANK'
  revisionId: string | null
  step: string | null
  state: CamDraftState
  notes: string | null
  sentToRoutingAt: string | null
  sentOperationCount: number | null
  updatedAt: string
}
export type CamDraftSave = Pick<CamDraft, 'mode' | 'revisionId' | 'step' | 'state' | 'notes'>

export interface CadModelRow { id: string; name: string; itemId: string | null; stepRevisionId: string | null; stepMadeAt: string | null; updatedAt: string }
export interface CadModel extends CadModelRow { doc: import('../cad/cadDoc').CadDoc }
export interface CadModelSave { name: string; itemId?: string | null; doc: import('../cad/cadDoc').CadDoc }

export const cadApi = {
  list: (itemId?: string): Promise<CadModelRow[]> => api.get('/cam/cad', { params: itemId ? { itemId } : {} }).then((r) => r.data),
  get: (id: string): Promise<CadModel> => api.get(`/cam/cad/${id}`).then((r) => r.data),
  create: (body: CadModelSave): Promise<CadModel> => api.post('/cam/cad', body, NO_RETRY).then((r) => r.data),
  save: (id: string, body: CadModelSave): Promise<CadModel> => api.put(`/cam/cad/${id}`, body, NO_RETRY).then((r) => r.data),
  /** Records which model revision holds the STEP file made from this part */
  stepMade: (id: string, revisionId: string): Promise<CadModel> => api.put(`/cam/cad/${id}/step`, { revisionId }, NO_RETRY).then((r) => r.data),
  remove: (id: string): Promise<null> => api.delete(`/cam/cad/${id}`, NO_RETRY).then((r) => r.data),
}

export const camApi = {
  list: (params?: object) =>
    api.get('/cam/models', { params }).then((r) => r.data),
  /** multipart: file (.step / .stp), drawingNo, title?, itemId? */
  upload: (data: FormData) =>
    api.post('/cam/models', data, { headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data),
  open: (revId: string): Promise<CamModel> =>
    api.get(`/cam/models/${revId}`).then((r) => r.data),
  /** Manufacturability review: findings by severity, set-ups, difficulty, special tools */
  dfm: (revId: string): Promise<DfmReportData> =>
    api.get(`/cam/models/${revId}/dfm`).then((r) => r.data),
  /** The faces of the model, for the 3D view */
  shape: (revId: string): Promise<CamShape> =>
    api.get(`/cam/models/${revId}/shape`).then((r) => r.data),
  /** The bodies of an assembly file and the part / fixtures saved for this revision */
  assembly: (revId: string): Promise<CamAssemblyInfo> =>
    api.get(`/cam/models/${revId}/assembly`).then((r) => r.data),
  saveAssembly: (revId: string, choice: CamAssemblyChoice): Promise<CamAssemblyInfo> =>
    api.put(`/cam/models/${revId}/assembly`, choice, NO_RETRY).then((r) => r.data),
  /** The model editor's overlay of this revision: stock, added features, fixtures, and what they resolve to */
  edits: (revId: string): Promise<CamModelEdits> =>
    api.get(`/cam/models/${revId}/edits`).then((r) => r.data),
  saveEdits: (revId: string, doc: CamEditsDoc): Promise<CamModelEdits> =>
    api.put(`/cam/models/${revId}/edits`, doc, NO_RETRY).then((r) => r.data),
  clearEdits: (revId: string): Promise<CamModelEdits> =>
    api.delete(`/cam/models/${revId}/edits`, NO_RETRY).then((r) => r.data),
  /** Reads the model and returns the programs; changes nothing */
  generate: (revId: string, settings: CamSettings): Promise<CamResult> =>
    api.post(`/cam/models/${revId}/generate`, settings).then((r) => r.data),
  /** Lathe: the steps of each end (empty plan), or the programs for the steps chosen by hand */
  latheByHand: (revId: string, settings: CamSettings, plan: CamStepPlan): Promise<CamResult> =>
    api.post(`/cam/models/${revId}/lathe`, { ...settings, plan }).then((r) => r.data),
  /** The programs for operations chosen by hand on the model; changes nothing */
  manual: (revId: string, body: { style?: CamSettings['style']; fanucStd?: CamSettings['fanucStd']; mill: CamSettings['mill'] & { workOffset?: number; conventional?: boolean; deepDrill?: { maxRatio: number; maxRatioCoolant: number } } & CamHandMore; operations: CamManualOperation[]; zero?: CamZero; toolLife?: Record<string, { lifeMin: number | null; usedMin?: number }> }): Promise<CamManualResult> =>
    api.post(`/cam/models/${revId}/manual`, body).then((r) => r.data),
  /** Suggests an operation list from the holes and pockets and the tool library; changes nothing */
  propose: (revId: string, body: { materialGroup: CamMaterialGroup; features?: string[]; callouts?: Record<string, string>; reservedToolNos?: number[]; edgeBreakMm?: number }): Promise<CamProposal> =>
    api.post(`/cam/models/${revId}/propose`, body).then((r) => r.data),
  /** The item's draft (null = none yet) */
  getDraft: (itemId: string): Promise<CamDraft | null> =>
    api.get(`/cam/items/${itemId}/draft`).then((r) => r.data),
  saveDraft: (itemId: string, body: CamDraftSave): Promise<CamDraft> =>
    api.put(`/cam/items/${itemId}/draft`, body, NO_RETRY).then((r) => r.data),
  clearDraft: (itemId: string): Promise<null> =>
    api.delete(`/cam/items/${itemId}/draft`, NO_RETRY).then((r) => r.data),
  addToRoute: (revId: string, body: CamRouteChange): Promise<CamRouteStep[]> =>
    api.post(`/cam/models/${revId}/route`, body, NO_RETRY).then((r) => r.data),
}
