/**
 * A person typed the instrument (e.g. the one their inspection report names): keep it instead of the rule's suggestion.
 * The gauge-master match only stands when it was made for that same instrument.
 */
export const keepTypedInstrument = <T extends { measuringInstrument?: string | null; gaugeId?: string | null }>(values: T, typed: string | null | undefined): T => {
  const t = typed?.trim()
  if (!t || t === values.measuringInstrument) return values
  return { ...values, measuringInstrument: t, gaugeId: null }
}
