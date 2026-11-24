import { z } from 'zod'
import { downtimeReasonEnum } from '@/db/schema'
import { uuid, optText, optDate } from '@/utils/validation'

export const machineParams = z.object({ id: uuid })
export const downtimeParams = z.object({ id: uuid })

const windowQuery = z.object({ from: optDate.optional(), to: optDate.optional() })
export const historyQuery = windowQuery
export const partCountQuery = windowQuery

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
