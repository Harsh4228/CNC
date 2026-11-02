// Machine pause / stop reasons the operator picks from — kept in system_configs, edited in Admin → Settings.
import { z } from 'zod'
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { systemConfigs, downtimeReasonEnum } from '@/db/schema'
import { upsertConfig } from '@/modules/admin/admin.helpers'

const CONFIG_KEY = 'shopfloor.machine_stop_reasons'

/** label: what the operator reads · category: the downtime column it counts in on reports · use: Pause, Stop or both */
export const stopReasonSchema = z.object({
  label: z.string().trim().min(2).max(60),
  category: z.enum(downtimeReasonEnum.enumValues),
  use: z.enum(['PAUSE', 'STOP', 'BOTH']).default('BOTH'),
})
export const saveStopReasonsSchema = z.object({ reasons: z.array(stopReasonSchema).min(1, 'Keep at least one reason').max(40) })
export type StopReason = z.infer<typeof stopReasonSchema>

const DEFAULT_REASONS: StopReason[] = [
  { label: 'Machine breakdown', category: 'BREAKDOWN', use: 'BOTH' },
  { label: 'Power cut', category: 'POWER_CUT', use: 'BOTH' },
  { label: 'Air fault', category: 'AIR_FAULT', use: 'BOTH' },
  { label: 'Cutting oil', category: 'CUTTING_OIL', use: 'PAUSE' },
  { label: 'No load', category: 'NO_LOAD', use: 'PAUSE' },
  { label: 'Scrap removal', category: 'SCRAP_REMOVE', use: 'PAUSE' },
  { label: 'No material', category: 'NO_MATERIAL', use: 'PAUSE' },
  { label: 'Tool / setting change', category: 'CHANGEOVER', use: 'PAUSE' },
  { label: 'Waiting for inspection', category: 'WAITING_INSPECTION', use: 'PAUSE' },
  { label: 'Tool broken', category: 'BREAKDOWN', use: 'STOP' },
  { label: 'Wrong dimension / quality issue', category: 'OTHER', use: 'STOP' },
  { label: 'Safety issue', category: 'OTHER', use: 'STOP' },
  { label: 'Other', category: 'OTHER', use: 'BOTH' },
]

export const getStopReasons = async (): Promise<StopReason[]> => {
  const [row] = await db.select({ v: systemConfigs.configValue }).from(systemConfigs).where(eq(systemConfigs.configKey, CONFIG_KEY))
  if (!row?.v) return DEFAULT_REASONS
  try {
    const parsed = saveStopReasonsSchema.shape.reasons.safeParse(JSON.parse(row.v))
    return parsed.success ? parsed.data : DEFAULT_REASONS
  } catch { return DEFAULT_REASONS }
}

export const saveStopReasons = (reasons: StopReason[], updatedBy?: string) =>
  upsertConfig(CONFIG_KEY, JSON.stringify(reasons), 'SHOPFLOOR', updatedBy)
