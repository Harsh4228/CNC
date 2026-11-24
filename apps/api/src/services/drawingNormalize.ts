// Deterministic post-processing of an AI drawing extraction (limits, fits, general tolerances, instruments).
// Lives in services/drawingNormalize/*.ts; import from '@/services/drawingNormalize'.
export {
  type LimitType,
  type ToleranceSource,
  type DefaultTolerances,
  type SizeTable,
  type RawDimension,
  type GaugeRow,
  type ResolvedDimension,
  sizeKey,
  colKey,
  isoFit,
  iso2768Class,
  generalStandardName,
  iso2768Angle,
  titleBlockTolerance,
  iso2768,
  type ParsedTolerance,
  parseTolerance,
} from './drawingNormalize/tolerances'
export {
  suggestInstrument,
  matchGauge,
  resolveDimension,
  pickVariant,
  normalizeTable,
  resolveDrawing,
  machiningTarget,
} from './drawingNormalize/resolve'
