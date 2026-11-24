import { z } from 'zod'
import { downtimeReasonEnum } from '@/db/schema'
import { uuid, optText, optDate } from '@/utils/validation'
import { SIGNAL_STATES } from './machineSignals'

/**
 * One report from a machine's connector. `state` is required; the rest is what the controller shows. `at` is the
 * moment of the change (connectors that buffer while the network is down send the real time), else now.
 */
export const signalBody = z.object({
  state: z.enum(SIGNAL_STATES),
  at: optDate.optional(),
  spindleOn: z.boolean().optional().default(false),
  alarmCode: z.string().trim().max(50).optional().nullable(),
  alarmText: z.string().trim().max(255).optional().nullable(),
  partCount: z.number().int().min(0).max(2_000_000_000).optional().nullable(),
})
export type SignalBody = z.infer<typeof signalBody>

/** Several reports at once, oldest first (a connector catching up after the network was down) */
export const signalBatchBody = z.object({ signals: z.array(signalBody).min(1).max(500) })

export const machineParams = z.object({ id: uuid })
export const downtimeParams = z.object({ id: uuid })

const windowQuery = z.object({ from: optDate.optional(), to: optDate.optional() })
export const historyQuery = windowQuery
export const partCountQuery = windowQuery

export const connectorKeyBody = z.object({ on: z.boolean() })

export const stopReasonBody = z.object({
  reason: z.enum(downtimeReasonEnum.enumValues).refine(r => r !== 'NOT_GIVEN', 'Pick the reason the machine stopped'),
  notes: optText(500).optional(),
})

const minutes = (max: number) => z.coerce.number().int().min(1).max(max)
export const connectionSettingsBody = z.object({
  stopWithoutReasonMin: minutes(240),
  alarmTicketMin: minutes(480),
  offlineAfterMin: minutes(120),
})
