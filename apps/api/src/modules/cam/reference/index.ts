// The CAM reference collection (public data with sources): workholding, tool holders, control profiles, cutting ranges.
import { BUILDERS_NOT_FOUND, BUILDER_EXAMPLES, CONTROL_PROFILES } from './controls'
import { CUTTING_RANGES } from './cutting'
import { FANUC_STD_RULES, FANUC_STD_VARIANTS } from './fanucMill'
import { ALL_FIXTURE_PRESETS, ER_SIZES } from './fixtures'
import { PROBE_NOT_FOUND, PROBE_WORDS } from './probing'
import { SOURCES } from './sources'

export * from './types'
export * from './sources'
export * from './fixtures'
export * from './controls'
export * from './cutting'
export * from './probing'
export * from './fanucMill'

export const referenceCollection = () => ({
  sources: SOURCES, fixtures: ALL_FIXTURE_PRESETS, erSizes: ER_SIZES, controls: CONTROL_PROFILES,
  builderExamples: BUILDER_EXAMPLES, buildersNotFound: BUILDERS_NOT_FOUND, cutting: CUTTING_RANGES, probeWords: PROBE_WORDS, probeNotFound: PROBE_NOT_FOUND, fanucMill: { rules: FANUC_STD_RULES, variants: FANUC_STD_VARIANTS },
})
