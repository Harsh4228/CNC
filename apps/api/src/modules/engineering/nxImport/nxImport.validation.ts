// Body of "Import from NX → Save": the steps as the engineer left them in the review (nxPlan.ts NxStep, trimmed to
// what is saved). Numbers are minutes / mm; a blank time stays empty.
import { z } from 'zod'

const minutes = z.preprocess(v => (v === '' || v == null ? null : v), z.coerce.number().min(0).max(100_000).nullable())
const size = z.preprocess(v => (v === '' || v == null ? null : v), z.coerce.number().positive().max(100_000).nullable())

const stepTool = z.object({
  name: z.string().trim().min(1).max(255),
  toolType: z.enum(['END_MILL', 'FACE_MILL', 'BALL_NOSE', 'DRILL', 'CENTER_DRILL', 'TAP', 'CHAMFER_MILL']),
  diameterMm: size,
  cornerRadiusMm: size,
  lengthMm: size,
  number: z.preprocess(v => (v === '' || v == null ? null : v), z.coerce.number().int().min(0).max(9999).nullable()),
  cuttingSpeedMmin: size,
  feedMmRev: size,
})

const step = z.object({
  nxSetup: z.string().trim().max(255).default(''),
  machineType: z.preprocess(v => (v === '' || v == null ? null : v), z.string().trim().max(30).nullable()),
  setupTimeMin: minutes,
  cycleTimeMin: minutes,
  loadUnloadTimeMin: minutes,
  tools: z.array(stepTool).max(60).default([]),
  workInstructions: z.string().max(20_000).default(''),
})

export const nxImportConfirmSchema = z.object({
  /** "NX export" or "part file" — kept in the step note and the audit entry */
  source: z.enum(['NX export', 'part file']),
  steps: z.array(step).min(1, 'There are no steps to save').max(60),
})

/** Query of the preview: how an NX export is cut into steps (left out = the plan chooses and says which) */
export const nxPreviewQuerySchema = z.object({
  groupBy: z.enum(['setup', 'program']).optional(),
})

export type NxImportConfirm = z.infer<typeof nxImportConfirmSchema>
export type NxPreviewQuery = z.infer<typeof nxPreviewQuerySchema>
