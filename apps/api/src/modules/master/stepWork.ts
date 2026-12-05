// How a routing step is done — the one rule every screen and action follows:
//   MACHINE  a setup on a machine: machine type (or one exact machine), tools, NC program, setting approval, machine queues
//   MANUAL   in-house hand work without a machine (tapping, deburring, inspection…): any operator does it, no
//            machine, no tools, no setting approval
//   OUTSIDE  a vendor does it: sent and received back, vendor rate and days
// The step's kind is copied onto the work order's job card at release, so a later routing change does not move
// work that is already planned.

export const WORK_TYPES = ['MACHINE', 'MANUAL', 'OUTSIDE'] as const
export type WorkType = (typeof WORK_TYPES)[number]

/** Operation types done without a machine (the default kind of a step using them) */
export const NO_MACHINE_OPERATION_TYPES = ['INSPECTION', 'QUALITY_CHECK', 'DEBURRING', 'ASSEMBLY']

/** The step's kind: as chosen, else from the outsourced flag and the operation's type */
export const workTypeOf = (
  step: { workType?: string | null; isExternal?: boolean | null },
  operationType?: string | null,
): WorkType => {
  if (step.workType && (WORK_TYPES as readonly string[]).includes(step.workType)) return step.workType as WorkType
  if (step.isExternal) return 'OUTSIDE'
  if (operationType === 'EXTERNAL') return 'OUTSIDE'
  return operationType && NO_MACHINE_OPERATION_TYPES.includes(operationType) ? 'MANUAL' : 'MACHINE'
}

/**
 * The step's fields made consistent with its kind: only machine steps keep machine data, only outside steps keep
 * vendor data; isExternal mirrors OUTSIDE for the code that still reads it.
 */
export function stepFieldsFor<T extends Record<string, unknown>>(workType: WorkType, values: T) {
  // Sent outside (Item → Outside) is its own choice: the step keeps its kind (machine / in-house) for the ideal routing
  const ext = workType === 'OUTSIDE' || values.isExternal === true
  const out: Record<string, unknown> = { ...values, workType, isExternal: ext }
  if (workType !== 'MACHINE') {
    Object.assign(out, {
      machineType: null, machineId: null, pocketCount: null, ncProgramRef: null, cuttingSpeedMmin: null, feedMmRev: null,
      depthOfCutMm: null, spindleRpm: null, coolantType: null, surfaceFinishRa: null, settingApprovalRequired: false,
    })
  }
  if (workType === 'OUTSIDE') Object.assign(out, { setupTimeMin: null, cycleTimeMin: null, loadUnloadTimeMin: null, unloadTimeMin: null, measureTimeMin: null, fixtureCode: null })
  if (!ext) Object.assign(out, { vendorId: null, externalRate: null, externalRateUnit: null, vendorDays: null })
  return out as T & { workType: WorkType; isExternal: boolean }
}
