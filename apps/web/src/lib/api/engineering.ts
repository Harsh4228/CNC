// API calls: Engineering (drawings, NC programs, PPAP, AI extraction). Import from '@/lib/api', not from this file.
import api, { NO_RETRY, AI_UPLOAD, type AiJobStart, type ModelGeometry } from './client'

// ─── Import from NX (mirrors apps/api/src/modules/engineering/nxImport/nxPlan.ts) ────────────────────────────
export type NxToolType = 'END_MILL' | 'FACE_MILL' | 'BALL_NOSE' | 'DRILL' | 'CENTER_DRILL' | 'TAP' | 'CHAMFER_MILL'
export interface NxStepTool {
  name: string; toolType: NxToolType; diameterMm: number | null; cornerRadiusMm: number | null; lengthMm: number | null
  number: number | null; sizeFrom: 'NX' | 'NAME' | 'NONE'; cuttingSpeedMmin: number | null; feedMmRev: number | null
}
export interface NxStep {
  nxSetup: string; sequence: number; operationName: string; machineType: string | null
  setupTimeMin: number | null; setupTimeFrom: 'RECORDED' | 'ALLOWANCE'
  cycleTimeMin: number | null; loadUnloadTimeMin: number | null; cuttingMin: number | null; toolChangeMin: number; timedOperations: number
  operations: { name: string; type: string | null; tool: string | null; program: string | null; toolpathMin: number | null; detail?: string | null }[]
  programs: string[]; tools: NxStepTool[]; workInstructions: string
}
export type NxStepInput = Pick<NxStep, 'nxSetup' | 'machineType' | 'setupTimeMin' | 'cycleTimeMin' | 'loadUnloadTimeMin' | 'workInstructions'>
  & { tools: Omit<NxStepTool, 'sizeFrom'>[] }
/** How an NX export is cut into steps: by NX setup (MCS) or by NC program */
export type NxGrouping = 'setup' | 'program'
export interface NxPreview {
  proposal: {
    source: 'EXPORT' | 'PART_FILE'; partName: string | null; nxVersion: string | null; steps: NxStep[]; notes: string[]
    grouping?: { used: NxGrouping; options: { value: NxGrouping; steps: number }[] }
  }
  machineTypes: { code: string; name: string }[]
  toolMatches: Record<string, { code: string; name: string } | null>
  currentSteps: number
}

// ─── Engineering ──────────────────────────────────────────────────────────────

export const engineeringApi = {
  // Drawings
  getDrawings: (params?: Record<string, unknown>) =>
    api.get('/engineering/drawings', { params }).then((r) => r.data),
  getDrawing: (id: string) =>
    api.get(`/engineering/drawings/${id}`).then((r) => r.data),
  /** Edit drawing details / item link (itemId null = Unassigned); isPrimary makes it the item's primary drawing. */
  updateDrawing: (id: string, data: { drawingNo?: string; title?: string | null; drawingType?: string; itemId?: string | null; isPrimary?: boolean }) =>
    api.put(`/engineering/drawings/${id}`, data).then((r) => r.data),
  /**
   * The one drawing upload (multipart, file required). New drawing: drawingNo, title?, drawingType?, itemId?, isPrimary?.
   * Revision: isRevision=true + drawingId (+ itemId). Both: revision, changeNotes?, receivedDate?, customerRef?, file.
   */
  uploadDrawing: (data: FormData) =>
    api.post('/engineering/drawings', data, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }).then((r) => r.data),
  approveDrawingRevision: (revId: string) =>
    api.put(`/engineering/drawings/revisions/${revId}/approve`).then((r) => r.data),
  /** Admin only: approved → pending approval, reason kept in the audit log */
  revertDrawingApproval: (revId: string, reason: string) =>
    api.post(`/engineering/drawings/revisions/${revId}/revert-approval`, { reason }).then((r) => r.data),
  /** Dimensions tab Save: every pending edit / new row / deleted row / verify tick of a revision */
  /** Older revisions of the same drawing that have dimensions to copy */
  getDimensionCopySources: (revId: string): Promise<{ id: string; revision: string; dimensions: number }[]> =>
    api.get(`/engineering/drawings/revisions/${revId}/dimensions/copy-sources`).then((r) => r.data),
  /** Starts this revision with an older revision's dimensions (left to verify against the new drawing) */
  copyDimensions: (revId: string, fromRevisionId: string): Promise<{ copied: number; linked: number; from: string; to: string }> =>
    api.post(`/engineering/drawings/revisions/${revId}/dimensions/copy`, { fromRevisionId }).then((r) => r.data),
  /** Balloons: put every dimension on the drawing and number it (renumber = 1..N again), drag one, the page picture */
  autoBalloon: (revId: string, renumber = false): Promise<{ total: number; placed: number }> =>
    api.post(`/engineering/drawings/revisions/${revId}/balloons`, { renumber }).then((r) => r.data),
  moveBalloon: (dimId: string, spot: { page: number; x: number; y: number }) =>
    api.put(`/engineering/drawings/dimensions/${dimId}/balloon`, spot).then((r) => r.data),
  getDrawingPage: (revId: string, page: number) =>
    api.get(`/engineering/drawings/revisions/${revId}/page.png`, { params: { page }, responseType: 'blob' })
      .then((r) => ({ blob: r.data as Blob, pageCount: Number(r.headers?.['x-page-count'] ?? 1) || 1 })),
  saveDimensionBatch: (revId: string, batch: { updates: { id: string; data: Record<string, unknown> }[]; creates: Record<string, unknown>[]; deletes: string[]; verify: string[]; unverify: string[] }) =>
    api.post(`/engineering/drawings/revisions/${revId}/dimensions/batch`, batch).then((r) => r.data),

  // Engineering flow: drawing → dimensions → routing → NC.
  // AI steps return { jobId } at once — wrap them in runAiJob() to wait for the result.
  getAiStatus: () =>
    api.get('/engineering/ai-status').then((r) => r.data),
  getItemFlowStatus: (itemId: string) =>
    api.get(`/engineering/items/${itemId}/flow-status`).then((r) => r.data),

  /** Reads the drawing (AI job); `support` = what the casting drawing and the 3D model said, for a more accurate reading */
  analyzeDrawing: (file: File, support?: { casting?: Record<string, unknown> | null; model?: ModelGeometry | null }) => {
    const fd = new FormData()
    fd.append('file', file)
    if (support && (support.casting || support.model)) fd.append('support', JSON.stringify(support))
    return api.post('/engineering/drawings/analyze', fd, AI_UPLOAD).then((r) => r.data as AiJobStart)
  },
  /** A STEP / STL model → overall size, volume, round faces (no AI; the server does not keep this copy) */
  readModel: (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return api.post('/engineering/drawings/read-model', fd, AI_UPLOAD).then((r) => r.data as ModelGeometry)
  },
  /** A new item that takes over a drawing from the Ballooning module */
  createItemFromBallooned: (data: unknown) =>
    api.post('/engineering/items-from-ballooned', data, NO_RETRY).then((r) => r.data),
  /** An existing item takes over a ballooned drawing: a new revision of its drawing (drawingId), else a drawing of its own */
  adoptBallooned: (data: { revisionId: string; itemId: string; drawingId?: string; revision?: string; changeNotes?: string }) =>
    api.post('/engineering/drawings/adopt-ballooned', data, NO_RETRY).then((r) => r.data as { drawingId: string; revisionId: string; drawingNo: string; revision: string }),
  createItemFromDrawing: (data: unknown) =>
    api.post('/engineering/items-from-drawing', data, NO_RETRY).then((r) => r.data),
  /** Casting / forging drawing → weight, material, number / revision, size, heat treatment, tests (AI job) */
  readCastingDrawing: (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return api.post('/engineering/drawings/read-casting', fd, AI_UPLOAD).then((r) => r.data as AiJobStart)
  },
  /** Re-read a saved casting / forging drawing revision (AI job) */
  readCastingRevision: (revisionId: string) =>
    api.post(`/engineering/drawings/revisions/${revisionId}/read-casting`, {}, NO_RETRY).then((r) => r.data as AiJobStart),
  /** Deletes a revision uploaded by mistake (refused once approved or used on a quote / order) */
  deleteDrawingRevision: (revisionId: string) =>
    api.delete(`/engineering/drawings/revisions/${revisionId}`).then((r) => r.data as { drawingDeleted: boolean; currentRevision: string | null }),
  /** Package link: the casting / forging revision a finish revision is made from (null = none) */
  setRevisionCasting: (revisionId: string, castingRevisionId: string | null) =>
    api.put(`/engineering/drawings/revisions/${revisionId}/casting`, { castingRevisionId }).then((r) => r.data),
  /** 3D model of a drawing revision (same number and revision letter) */
  uploadRevisionModel: (revisionId: string, file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return api.post(`/engineering/drawings/revisions/${revisionId}/model`, fd, { headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data)
  },

  /** Read the drawing with AI — all of it, or only some balloons, following the engineer's instructions */
  extractDrawingDimensions: (revId: string, request?: { instructions?: string | null; balloons?: string | null }) =>
    api.post(`/engineering/drawings/revisions/${revId}/extract`, request ?? {}, NO_RETRY).then((r) => r.data as AiJobStart),
  /** The re-read conversation of a revision (oldest first) */
  getReadRequests: (revId: string) =>
    api.get(`/engineering/drawings/revisions/${revId}/read-requests`).then((r) => r.data as ReadRequest[]),
  setDrawingVariant: (revId: string, size: string) =>
    api.put(`/engineering/drawings/revisions/${revId}/variant`, { size }).then((r) => r.data),
  setDrawingDefaultTolerance: (revId: string, data: { linear: string; angular: string }) =>
    api.put(`/engineering/drawings/revisions/${revId}/default-tolerance`, data).then((r) => r.data),
  setCurrentDrawingRevision: (revId: string) =>
    api.put(`/engineering/drawings/revisions/${revId}/set-current`).then((r) => r.data),
  getRevisionRoutings: (revId: string) =>
    api.get(`/engineering/drawings/revisions/${revId}/routings`).then((r) => r.data),
  getDrawingExtraction: (revId: string) =>
    api.get(`/engineering/drawings/revisions/${revId}/extraction`).then((r) => r.data),
  createDimension: (revId: string, data: Record<string, unknown>) =>
    api.post(`/engineering/drawings/revisions/${revId}/dimensions`, data).then((r) => r.data),
  /** Several dimensions onto one routing step (null = off their step): linked and added to the step's checks */
  /** add: on this setup too · move: only on this setup · remove: off this setup (none = off every setup) */
  assignDimensions: (revisionId: string, dimensionIds: string[], routingOperationId: string | null, mode: 'add' | 'move' | 'remove' = 'move') =>
    api.post(`/engineering/drawings/revisions/${revisionId}/dimensions/assign`, { dimensionIds, routingOperationId, mode })
      .then((r) => r.data as { linked: number; checksAdded: number }),
  /** Every setup each dimension is on: { dimensionId: routingOperationId[] } */
  dimensionSteps: (revisionId: string) =>
    api.get(`/engineering/drawings/revisions/${revisionId}/dimensions/steps`).then((r) => r.data as Record<string, string[]>),
  updateDimension: (dimId: string, data: Record<string, unknown>) =>
    api.put(`/engineering/drawings/dimensions/${dimId}`, data).then((r) => r.data),
  deleteDimension: (dimId: string) =>
    api.delete(`/engineering/drawings/dimensions/${dimId}`).then((r) => r.data),
  /** AI / text / Excel rows are suggestions until verified; no ids = verify all of the revision */
  verifyDimensions: (revId: string, ids?: string[]) =>
    api.post(`/engineering/drawings/revisions/${revId}/dimensions/verify`, { ids }).then((r) => r.data),
  unverifyDimensions: (revId: string, ids: string[]) =>
    api.post(`/engineering/drawings/revisions/${revId}/dimensions/unverify`, { ids }).then((r) => r.data),
  /** The .xlsx (Blob): blank template, or with current = true the revision's dimensions to edit and upload again */
  downloadDimensionTemplate: (revId: string, current = false) =>
    api.get(`/engineering/drawings/revisions/${revId}/dimensions/template.xlsx`, { params: current ? { current: true } : undefined, responseType: 'blob' }).then((r) => r.data as Blob),
  /** confirm = false → preview (new / updated / unchanged / removed / errors); true → apply (refused while rows have errors) */
  importDimensions: (revId: string, file: File, confirm: boolean) => {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('confirm', String(confirm))
    return api.post(`/engineering/drawings/revisions/${revId}/dimensions/import`, fd, { ...NO_RETRY, headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data)
  },
  /** Drawing vs Item: primary drawing's reading compared with the item */
  getDrawingConflicts: (itemId: string) =>
    api.get(`/engineering/items/${itemId}/drawing-conflicts`).then((r) => r.data),
  applyDrawingFields: (itemId: string, fields: string[]) =>
    api.post(`/engineering/items/${itemId}/drawing-conflicts/apply`, { fields }).then((r) => r.data),

  /** Plan the process; with instructions and/or the plan under review it improves that plan (else the saved routing) */
  planProcess: (revId: string, data?: { instructions?: string; previousPlan?: PreviousPlanStep[]; withoutModel?: boolean }) =>
    api.post(`/engineering/drawings/revisions/${revId}/plan-process`, data ?? {}, NO_RETRY).then((r) => r.data as AiJobStart),
  confirmPlan: (revId: string, data: unknown) =>
    api.post(`/engineering/drawings/revisions/${revId}/confirm-plan`, data, NO_RETRY).then((r) => r.data),
  generateNcCode: (routingOpId: string, data: { machineId?: string | null; controller?: string | null; programRef?: string | null; ncVersionId?: string | null }) =>
    api.post(`/engineering/routing-operations/${routingOpId}/generate-nc-code`, data, NO_RETRY).then((r) => r.data as AiJobStart),
  saveNcProgram: (routingOpId: string, data: unknown) =>
    api.post(`/engineering/routing-operations/${routingOpId}/nc-program`, data, NO_RETRY).then((r) => r.data),

  // NC Programs
  getNCPrograms: (params?: Record<string, unknown>) =>
    api.get('/engineering/nc-programs', { params }).then((r) => r.data),
  getNCProgram: (id: string) =>
    api.get(`/engineering/nc-programs/${id}`).then((r) => r.data),
  uploadNCProgram: (data: FormData) =>
    api.post('/engineering/nc-programs/upload', data, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }).then((r) => r.data),
  /** Prove-out: DRAFT → PROVEN (first piece OK) → RELEASED (operators get it) */
  proveNcVersion: (programId: string, versionId: string) =>
    api.put(`/engineering/nc-programs/${programId}/versions/${versionId}/prove`).then((r) => r.data),
  releaseNcVersion: (programId: string, versionId: string) =>
    api.put(`/engineering/nc-programs/${programId}/versions/${versionId}/release`).then((r) => r.data),
  /** Admin only: Released → Proven, reason kept in the audit log */
  revertNcRelease: (programId: string, versionId: string, reason: string) =>
    api.post(`/engineering/nc-programs/${programId}/versions/${versionId}/revert-release`, { reason }).then((r) => r.data),

  // Setup plan + programmer verification workflow
  generateSetupPlan: (routingOpId: string, data: { machineId?: string | null; ncVersionId?: string | null }) =>
    api.post(`/engineering/routing-operations/${routingOpId}/generate-setup-plan`, data, NO_RETRY).then((r) => r.data as AiJobStart),
  approveSetupPlan: (programId: string, versionId: string, setupPlan: unknown) =>
    api.post(`/engineering/nc-programs/${programId}/versions/${versionId}/approve-setup-plan`, { setupPlan }, NO_RETRY).then((r) => r.data),
  /** Prove-out: the next batch runs the verified draft; the first-off approval of that run proves it */
  sendForProveOut: (programId: string, versionId: string) =>
    api.post(`/engineering/nc-programs/${programId}/versions/${versionId}/send-for-prove-out`, {}, NO_RETRY).then((r) => r.data),
  withdrawProveOut: (programId: string, versionId: string) =>
    api.post(`/engineering/nc-programs/${programId}/versions/${versionId}/withdraw-prove-out`, {}, NO_RETRY).then((r) => r.data),
  /** Tool room fixtures in service, for the setup plan */
  getFixtureOptions: (search?: string) =>
    api.get('/engineering/fixture-options', { params: { search: search || undefined } }).then((r) => r.data),
  /** The item's 3D model for the code simulator (404 with a plain message when there is none) */
  getNcModelShape: (programId: string) =>
    api.get(`/engineering/nc-programs/${programId}/model-shape`).then((r) => r.data),
  /** Code into a draft version (kept with its setup plan): from the editor / AI, or the CAM system's posted file */
  saveVersionCode: (programId: string, versionId: string, data: { code: string; source: 'AI' | 'MANUAL' }) =>
    api.put(`/engineering/nc-programs/${programId}/versions/${versionId}/code`, data, NO_RETRY).then((r) => r.data),
  uploadVersionFile: (programId: string, versionId: string, data: FormData) =>
    api.post(`/engineering/nc-programs/${programId}/versions/${versionId}/file`, data, { ...NO_RETRY, headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data),
  fillPlaceholder: (programId: string, versionId: string, data: { featureId: string; code: string }) =>
    api.post(`/engineering/nc-programs/${programId}/versions/${versionId}/fill-placeholder`, data, NO_RETRY).then((r) => r.data),
  recordSimulation: (programId: string, versionId: string, data: FormData) =>
    api.post(`/engineering/nc-programs/${programId}/versions/${versionId}/simulation`, data, { ...NO_RETRY, headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data),
  getSetupSheet: (programId: string, versionId: string) =>
    api.get(`/engineering/nc-programs/${programId}/versions/${versionId}/setup-sheet`).then((r) => r.data),
  getToolOffsetSheet: (programId: string, versionId: string) =>
    api.get(`/engineering/nc-programs/${programId}/versions/${versionId}/tool-offset-sheet`).then((r) => r.data),
  /** The full NC workflow of a routing step: its open draft, else a new empty draft (setup plan first) */
  // Customer queries on a drawing revision (an open one blocks approving the routing)
  getDrawingQueries: (revId: string) =>
    api.get(`/engineering/drawings/revisions/${revId}/queries`).then((r) => r.data as DrawingQuery[]),
  raiseDrawingQuery: (revId: string, data: { question: string; balloonNo?: string | null }) =>
    api.post(`/engineering/drawings/revisions/${revId}/queries`, data, NO_RETRY).then((r) => r.data as DrawingQuery[]),
  answerDrawingQuery: (id: string, answer: string) =>
    api.post(`/engineering/drawing-queries/${id}/answer`, { answer }, NO_RETRY).then((r) => r.data as DrawingQuery[]),
  reopenDrawingQuery: (id: string) =>
    api.post(`/engineering/drawing-queries/${id}/reopen`, {}, NO_RETRY).then((r) => r.data as DrawingQuery[]),

  // Work instructions (steps without an NC program): Draft → Reviewed → Released
  getWorkInstruction: (opId: string) =>
    api.get(`/engineering/routing-operations/${opId}/work-instruction`).then((r) => r.data as WorkInstruction | null),
  startWorkInstruction: (opId: string) =>
    api.post(`/engineering/routing-operations/${opId}/work-instruction`, {}, NO_RETRY).then((r) => r.data as WorkInstruction),
  saveWorkInstruction: (id: string, vId: string, data: Partial<Pick<WorkInstructionVersion, 'setupNotes' | 'inputCondition' | 'machineSettings' | 'safetyNotes' | 'changeNote' | 'steps'>>) =>
    api.put(`/engineering/work-instructions/${id}/versions/${vId}`, data, NO_RETRY).then((r) => r.data as WorkInstructionVersion),
  workInstructionAction: (id: string, vId: string, action: 'review' | 'back-to-draft' | 'release') =>
    api.post(`/engineering/work-instructions/${id}/versions/${vId}/${action}`, {}, NO_RETRY).then((r) => r.data as WorkInstruction),
  newWorkInstructionVersion: (id: string) =>
    api.post(`/engineering/work-instructions/${id}/new-version`, {}, NO_RETRY).then((r) => r.data as WorkInstruction),

  startNcWorkflow: (opId: string, data: { programNo: string; controller?: string | null; machineId?: string | null }) =>
    api.post(`/engineering/routing-operations/${opId}/nc-workflow`, data, NO_RETRY)
      .then((r) => r.data as { programId: string; versionId: string; version: number; reused: boolean }),
  /** Edit as new version: a proven / released version's code + setup plan → a new DRAFT (or the open draft) */
  newDraftFromVersion: (programId: string, versionId: string) =>
    api.post(`/engineering/nc-programs/${programId}/versions/${versionId}/new-draft`, {}, NO_RETRY)
      .then((r) => r.data as { programId: string; versionId: string; version: number; reused: boolean }),
  /** "Download for NX": zip with the part model, program, setup plan, tools and the NX setup journal */
  downloadNxPackage: (programId: string, versionId: string) =>
    api.get(`/engineering/nc-programs/${programId}/versions/${versionId}/nx-package`, { responseType: 'blob' })
      .then((r) => ({ blob: r.data as Blob, fileName: /filename="([^"]+)"/.exec(String(r.headers?.['content-disposition'] ?? ''))?.[1] ?? 'spindleiq_nx_package.zip' })),
  /** Import from NX: the journal (.py) to run in NX, then the export (.json) or the part (.prt) → proposed steps (nothing saved) → the reviewed steps saved */
  downloadNxJournal: () =>
    api.get('/engineering/nx-import/journal', { responseType: 'blob' })
      .then((r) => ({ blob: r.data as Blob, fileName: /filename="([^"]+)"/.exec(String(r.headers?.['content-disposition'] ?? ''))?.[1] ?? 'spindleiq_export_cam.py' })),
  previewNxImport: (itemId: string, file: File, groupBy?: NxGrouping) => {
    const fd = new FormData()
    fd.append('file', file)
    return api.post(`/engineering/items/${itemId}/nx-import/preview`, fd, { ...NO_RETRY, params: groupBy ? { groupBy } : undefined, headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data as NxPreview)
  },
  confirmNxImport: (itemId: string, data: { source: 'NX export' | 'part file'; steps: NxStepInput[] }) =>
    api.post(`/engineering/items/${itemId}/nx-import/confirm`, data, NO_RETRY).then((r) => r.data),
  updateDncProgramNo: (opId: string, dncProgramNo: string | null) =>
    api.put(`/engineering/routing-operations/${opId}/dnc-program-no`, { dncProgramNo }).then((r) => r.data),

  // PPAP Documents
  getPPAPDocuments: (params?: Record<string, unknown>) =>
    api.get('/engineering/ppap-documents', { params }).then((r) => r.data),
  // Alias used by ItemDetail.tsx
  getPPAP: (params?: Record<string, unknown>) =>
    api.get('/engineering/ppap-documents', { params }).then((r) => r.data),
  createPPAPDocument: (data: FormData) =>
    api.post('/engineering/ppap-documents', data, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }).then((r) => r.data),
  updatePPAPDocument: (id: string, data: FormData | Record<string, unknown>) => {
    if (data instanceof FormData) {
      return api.put(`/engineering/ppap-documents/${id}`, data, {
        headers: { 'Content-Type': 'multipart/form-data' },
      }).then((r) => r.data)
    }
    return api.put(`/engineering/ppap-documents/${id}`, data).then((r) => r.data)
  },
}

export interface DrawingQuery {
  id: string; revisionId: string; balloonNo: string | null; question: string; raisedAt: string; raisedByName: string | null
  answer: string | null; answeredAt: string | null; status: 'OPEN' | 'CLOSED'
}

export interface WorkInstructionStep {
  text: string; tool?: string | null; speed?: string | null; feed?: string | null; depthOfCut?: string | null; coolant?: string | null; check?: string | null
}

export interface WorkInstructionVersion {
  id: string; version: number; status: 'DRAFT' | 'REVIEWED' | 'RELEASED' | 'SUPERSEDED'
  setupNotes: string | null; inputCondition: string | null; machineSettings: string | null; safetyNotes: string | null; changeNote: string | null
  steps: WorkInstructionStep[]; createdAt: string; updatedAt: string; reviewedAt: string | null; releasedAt: string | null
}

export interface WorkInstruction { id: string; wiNo: string; routingOperationId: string; versions: WorkInstructionVersion[] }

export interface ReadRequest {
  id: string; instructions: string | null; balloons: string | null; found: number | null; stillMissing: string | null
  status: 'OK' | 'FAILED'; error: string | null; createdAt: string; by: string | null
}

/** One step of the plan the AI is asked to improve */
export type PreviousPlanStep = {
  sequence: number; operationName: string; machineType?: string | null; isExternal?: boolean; vendorCode?: string | null
  setupTimeMin?: number | null; cycleTimeMin?: number | null; balloons?: string[]; tools?: string[]
  /** The CAM program the step runs, and the values the engineer gave: the server keeps them when planning again */
  camProgramRef?: string | null; fromInstructions?: Array<'SETUP_TIME' | 'CYCLE_TIME' | 'CUTTING_DATA'>
  cuttingSpeedMmin?: number | null; feedMmRev?: number | null
}
