// Quoting rate per machine type. A routing step names a machine TYPE (the job goes to whichever machine
// of that type is free), so quotes use the type's rate: a fixed rate from machine_type_rates when set,
// else the average hour rate of the active machines of that type that HAVE a rate — a machine whose costs were
// never entered (rate 0) must not pull the average down, or quotes come out too cheap. A machine's own hourly_rate override
// counts as its rate; otherwise its rate is calculated from cost heads + depreciation (machineCost.ts).
import { eq, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { machines, machineCosts, costHeads, machineTypeRates, machineTypeEnum } from '@/db/schema'
import { getCostingSettings } from '@/services/costingSettings'
import { machineHourRate } from './machineCost'

export type MachineType = (typeof machineTypeEnum.enumValues)[number]

export interface MachineTypeRate {
  machineType: MachineType
  /** Rate the quote uses (₹ per productive hour) or null when the type has no machines and no fixed rate */
  rate: number | null
  source: 'FIXED' | 'AVERAGE' | 'NONE'
  averageRate: number | null
  fixedRate: number | null
  /** Rate for setup time; null = the same as the run rate */
  setupRate: number | null
  machineCount: number
  /** Active machines of the type with no rate yet (no cost heads, depreciation or own hourly rate) */
  unratedCount: number
  machines: { id: string; code: string; name: string; rate: number }[]
}

const money = (v: number) => Math.round(v * 100) / 100

/** Hour rate of every active machine (own fixed rate, else calculated). */
export const activeMachineRates = async () => {
  const { defaultUtilizationPercent } = await getCostingSettings()
  const rows = await db.select().from(machines).where(eq(machines.isActive, true))
  const ids = rows.map(m => m.id)
  const lines = ids.length
    ? await db
      .select({ machineId: machineCosts.machineId, amount: machineCosts.amount, basis: costHeads.basis })
      .from(machineCosts)
      .innerJoin(costHeads, eq(machineCosts.costHeadId, costHeads.id))
      .where(inArray(machineCosts.machineId, ids))
    : []
  const rates = rows.map(m => {
    const own = m.hourlyRate === null ? null : Number(m.hourlyRate)
    const computed = machineHourRate({ ...m, defaultUtilizationPercent }, lines.filter(l => l.machineId === m.id)).total
    return { id: m.id, code: m.code, name: m.name, machineType: m.machineType, rate: own ?? computed }
  })
  return rates
}

/** One row per machine type (all enum values), with the rate quotes will use. */
export const getMachineTypeRates = async (): Promise<MachineTypeRate[]> => {
  const [perMachine, fixed] = await Promise.all([
    activeMachineRates(),
    db.select({ machineType: machineTypeRates.machineType, hourlyRate: machineTypeRates.hourlyRate, setupHourlyRate: machineTypeRates.setupHourlyRate }).from(machineTypeRates),
  ])
  const num = (v: string | null | undefined) => (v === null || v === undefined ? null : Number(v))
  const fixedByType = new Map(fixed.map(f => [f.machineType, num(f.hourlyRate)]))
  const setupByType = new Map(fixed.map(f => [f.machineType, num(f.setupHourlyRate)]))
  const typeRates = machineTypeEnum.enumValues.map((machineType): MachineTypeRate => {
    const ofType = perMachine.filter(m => m.machineType === machineType)
    const rated = ofType.filter(m => m.rate > 0)
    const averageRate = rated.length ? money(rated.reduce((s, m) => s + m.rate, 0) / rated.length) : null
    const fixedRate = fixedByType.get(machineType) ?? null
    const rate = fixedRate ?? averageRate
    return {
      machineType,
      rate,
      source: fixedRate !== null ? 'FIXED' : averageRate !== null ? 'AVERAGE' : 'NONE',
      averageRate,
      fixedRate,
      setupRate: setupByType.get(machineType) ?? null,
      machineCount: ofType.length,
      unratedCount: ofType.length - rated.length,
      machines: ofType.map(({ id, code, name, rate: r }) => ({ id, code, name, rate: r })),
    }
  })
  return typeRates
}

/** Sets the fixed run rate and the setup rate of a machine type; null clears one (both null = no row at all). */
export const setMachineTypeRate = async (machineType: MachineType, hourlyRate: number | null, setupHourlyRate: number | null = null) => {
  if (hourlyRate === null && setupHourlyRate === null) {
    await db.delete(machineTypeRates).where(eq(machineTypeRates.machineType, machineType))
  } else {
    const values = {
      hourlyRate: hourlyRate === null ? null : String(hourlyRate),
      setupHourlyRate: setupHourlyRate === null ? null : String(setupHourlyRate),
    }
    await db.insert(machineTypeRates)
      .values({ machineType, ...values })
      .onConflictDoUpdate({ target: machineTypeRates.machineType, set: { ...values, updatedAt: new Date() } })
  }
  const all = await getMachineTypeRates()
  return all.find(r => r.machineType === machineType)!
}
