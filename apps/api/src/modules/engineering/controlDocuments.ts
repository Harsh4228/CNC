// Every machining step runs from one controlling document: a released NC program (or a draft sent for prove-out),
// or a released work instruction for a machine without a program. When the company switches the rule on
// (Admin → Settings → NC program verification), a work order is not released while a machining step has neither.
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { systemConfigs } from '@/db/schema'

export const CONTROL_DOC_KEY = 'RELEASE_NEEDS_CONTROL_DOC'

/** 'true' = releasing a work order needs a program or work instruction on every machining step */
export const controlDocRequired = async (): Promise<boolean> => {
  const [row] = await db.select({ v: systemConfigs.configValue }).from(systemConfigs)
    .where(eq(systemConfigs.configKey, CONTROL_DOC_KEY)).limit(1)
  return row?.v === 'true'
}

export interface StepForControl { id: string | null; sequence: number; kind: string }

/** Op numbers of the machining steps that have neither a program nor a released work instruction */
export const stepsWithoutControlDoc = (
  steps: StepForControl[], programs: Map<string, unknown>, instructions: Map<string, unknown>,
): number[] =>
  steps.filter(s => s.kind === 'MACHINE' && s.id && !programs.has(s.id) && !instructions.has(s.id)).map(s => s.sequence)

export const controlDocMessage = (woNo: string, ops: number[]) =>
  `${woNo} cannot be released: Op ${ops.join(', Op ')} ${ops.length === 1 ? 'has' : 'have'} no released NC program or work instruction. ` +
  'Open the item\'s routing → the step → Setup & NC program or Work instruction, and release it (or send the program for prove-out)'
