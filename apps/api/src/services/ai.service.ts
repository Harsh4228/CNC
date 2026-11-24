// AI service (Claude): drawing → process → machine. The calls live in services/ai/<step>.ts;
// import from '@/services/ai.service'.
export { AI_MODEL, isAiConfigured, isAiReadableDrawing } from './ai/core'
export {
  DIMENSION_TYPES,
  PART_TYPES,
  drawingExtractionZ,
  type AiExtractedDimension,
  type AiExtractResult,
  supportBlock,
  extractDrawing,
} from './ai/drawing'
export {
  MACHINE_TYPES,
  OPERATION_TYPES,
  TOOL_TYPES,
  type PlannedTool,
  type PlannedOperation,
  type ProcessPlanResult,
  type ProcessDimension,
  planProcess,
} from './ai/process'
export { CASTING_TESTS, type CastingReading, readCastingDrawing } from './ai/casting'
export { CONTROLLERS, type NcCodeResult, generateNcCode } from './ai/nc'
export {
  ZERO_METHODS,
  type SetupPlan,
  type SetupOperation,
  type SetupFeature,
  type SetupTool,
  generateSetupPlan,
  ensureNcPlaceholders,
  buildNcPlaceholder,
} from './ai/setupPlan'
