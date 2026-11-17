// How an NC program is verified before it reaches the machine — the rules the programmer workflow enforces.
//
// The MES cannot run NX, Vericut or Mastercam: the programmer simulates in their own software and signs the
// result here. A PASS is only accepted with evidence (the report / screenshot), every check of SIM_CHECKS declared,
// the machine whose model was used, and — when the company asks for it — by a different person than the one who
// wrote the code. The sign-off is tied to the exact file (sha256): different code is not covered by it.
import crypto from 'crypto'
import fs from 'fs'
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { systemConfigs } from '@/db/schema'

/** What a programmer confirms for a simulation PASS — the checks shops make in NX ISV / Vericut / Mastercam. */
export const SIM_CHECKS = [
  { key: 'postedCode', label: 'The posted G-code was simulated (not only the CAM toolpath)' },
  { key: 'machineModel', label: 'The model of this machine was used (axes, travels, spindle head)' },
  { key: 'fixtureModelled', label: 'Fixture, clamps and stock were modelled as set up on the machine' },
  { key: 'holdersModelled', label: 'Tool holders and stick-out were modelled as in the tool list' },
  { key: 'noCollision', label: 'No collision of tool, holder or spindle with part, fixture or clamps' },
  { key: 'noGouge', label: 'No gouges and no rapid moves into material' },
  { key: 'withinTravel', label: 'All moves within the machine travel limits' },
  { key: 'stockCompared', label: 'Machined result compared with the 3D model — no material left or over-cut' },
] as const

export type SimCheckKey = (typeof SIM_CHECKS)[number]['key']
export type SimChecklist = Partial<Record<SimCheckKey, boolean>>

/** The checks not confirmed in a checklist (all must be true for a PASS) */
export const missingSimChecks = (list: SimChecklist | null | undefined) =>
  SIM_CHECKS.filter(c => list?.[c.key] !== true)

/** sha256 of an NC file ('' when it cannot be read) — what a simulation sign-off is tied to */
export const ncFileHash = async (filePath: string | null): Promise<string> => {
  if (!filePath) return ''
  const content = await fs.promises.readFile(filePath).catch(() => null)
  return content ? crypto.createHash('sha256').update(content).digest('hex') : ''
}

/** Company setting key: a simulation PASS must be signed by someone other than the code's author */
export const SECOND_PERSON_KEY = 'NC_SIM_SECOND_PERSON'

export const secondPersonRequired = async (): Promise<boolean> => {
  const [row] = await db.select({ v: systemConfigs.configValue }).from(systemConfigs)
    .where(eq(systemConfigs.configKey, SECOND_PERSON_KEY)).limit(1)
  return row?.v === 'true'
}
