// Engineering flow (drawing → dimensions → process plan → NC program → setup / tool sheets). The steps live in
// modules/engineering/flow/*.ts; import from './engineeringFlow'.
export {
  type DimensionType,
  cut,
  balloonOrder,
  dimensionColumns,
  saveExtraction,
  itemModelSummary,
  loadRevision,
  assertPlanSource,
  resolveUploadedFile,
  type DimensionInput,
  recompute,
} from './flow/shared'
export {
  extractRevision,
  readRequests,
  analyzeUpload,
  reresolve,
  getRevisionExtraction,
  createDimension,
  updateDimension,
  deleteDimension,
} from './flow/extraction'
export { planProcessForRevision, generateNcCodeForOperation, generateSetupPlanForOperation } from './flow/planning'
export { generateSetupSheetData, generateToolOffsetSheetData } from './flow/sheets'
