// The work timer buttons on the operator's job screen — kept in system_configs, edited in Admin → Settings.
// Each button times one thing the operator does (setup, loading, cycle, chip cleaning…): its name is what the
// operator reads and what the time log keeps; its category is the activity it counts as on reports; "per piece"
// books the time on the piece being made.
import { z } from 'zod'
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { systemConfigs, activityTypeEnum } from '@/db/schema'
import { upsertConfig } from '@/modules/admin/admin.helpers'

const CONFIG_KEY = 'shopfloor.work_timers'

export const TIMER_COLORS = ['violet', 'sky', 'emerald', 'teal', 'amber', 'orange', 'rose', 'slate', 'indigo', 'lime'] as const

export const workTimerSchema = z.object({
  label: z.string().trim().min(2, 'Name the timer').max(30),
  category: z.enum(activityTypeEnum.enumValues),
  perPiece: z.boolean().default(false),
  color: z.enum(TIMER_COLORS).default('slate'),
  active: z.boolean().default(true),
})
export const saveWorkTimersSchema = z.object({
  timers: z.array(workTimerSchema).min(1, 'Keep at least one timer').max(16)
    .refine(t => new Set(t.map(x => x.label.toLowerCase())).size === t.length, { message: 'Two timers have the same name' }),
})
export type WorkTimer = z.infer<typeof workTimerSchema>

const DEFAULT_TIMERS: WorkTimer[] = [
  { label: 'Setup', category: 'SETUP', perPiece: false, color: 'violet', active: true },
  { label: 'Load', category: 'LOADING', perPiece: true, color: 'sky', active: true },
  { label: 'Cycle', category: 'CYCLE', perPiece: true, color: 'emerald', active: true },
  { label: 'Unload', category: 'UNLOADING', perPiece: true, color: 'sky', active: true },
  { label: 'QC', category: 'INSPECTION', perPiece: true, color: 'teal', active: true },
  { label: 'Tool', category: 'TOOL_CHANGE', perPiece: false, color: 'amber', active: true },
]

export const getWorkTimers = async (): Promise<WorkTimer[]> => {
  const [row] = await db.select({ v: systemConfigs.configValue }).from(systemConfigs).where(eq(systemConfigs.configKey, CONFIG_KEY))
  if (!row?.v) return DEFAULT_TIMERS
  try {
    const parsed = saveWorkTimersSchema.shape.timers.safeParse(JSON.parse(row.v))
    return parsed.success ? parsed.data : DEFAULT_TIMERS
  } catch { return DEFAULT_TIMERS }
}

export const saveWorkTimers = (timers: WorkTimer[], updatedBy?: string) =>
  upsertConfig(CONFIG_KEY, JSON.stringify(timers), 'SHOPFLOOR', updatedBy)
