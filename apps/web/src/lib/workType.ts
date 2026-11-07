// How a routing step / job / task is done (same rule as the server's master/stepWork.ts):
//   MACHINE  a setup on a machine — machine type, tools, NC, setting approval, machine queues
//   MANUAL   in-house hand work without a machine (tapping, deburring, inspection…) — any operator does it
//   OUTSIDE  a vendor does it — sent out and received back
import { Cog, Hand, Truck, type LucideIcon } from 'lucide-react'
import type { WorkType } from '@/types'

export type { WorkType }

/** Operation types done without a machine: the default kind of a step using them */
export const NO_MACHINE_OPERATION_TYPES = ['INSPECTION', 'QUALITY_CHECK', 'DEBURRING', 'ASSEMBLY']

export const WORK_KINDS: Record<WorkType, { label: string; short: string; icon: LucideIcon; hint: string; placeholder: string; tone: string }> = {
  MACHINE: { label: 'Machine', short: 'Machine', icon: Cog, hint: 'A setup on a machine', placeholder: 'VMC setup, CNC turning…', tone: 'text-primary' },
  MANUAL: { label: 'In-house', short: 'In-house', icon: Hand, hint: 'Hand work in the shop, no machine', placeholder: 'Tapping, deburring, inspection…', tone: 'text-emerald-700' },
  OUTSIDE: { label: 'Outside', short: 'Outside', icon: Truck, hint: 'A vendor does it', placeholder: 'Anodizing, plating, heat treatment…', tone: 'text-amber-700' },
}
export const WORK_TYPE_ORDER: WorkType[] = ['MACHINE', 'MANUAL', 'OUTSIDE']

/** The kind: as stored, else from the outsourced flag and the operation's type */
export const workTypeOf = (s: { workType?: string | null; isExternal?: boolean | null }, operationType?: string | null): WorkType => {
  if (s.workType === 'MACHINE' || s.workType === 'MANUAL' || s.workType === 'OUTSIDE') return s.workType
  if (s.isExternal || operationType === 'EXTERNAL') return 'OUTSIDE'
  return operationType && NO_MACHINE_OPERATION_TYPES.includes(operationType) ? 'MANUAL' : 'MACHINE'
}

/** The default kind of an operation from the master (when it is picked for a step) */
export const defaultWorkTypeFor = (operationType?: string | null): WorkType => workTypeOf({}, operationType)
