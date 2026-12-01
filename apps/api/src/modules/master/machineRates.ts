// Quoting rate per machine type. A routing step names a machine TYPE (the job goes to whichever machine
// of that type is free), so quotes use the type's rate: a fixed rate from machine_type_rates when set,
// else the average hour rate of the active machines of that type that HAVE a rate — a machine whose costs were
// never entered (rate 0) must not pull the average down, or quotes come out too cheap. A machine's own hourly_rate override
// counts as its rate; otherwise its rate is calculated from cost heads + depreciation (machineCost.ts).
import { asc, eq, inArray } from 'drizzle-orm'
import { shopSharePerHour, shareFor } from '@/services/shopOverhead'
import { db } from '@/config/database'
import { machines, machineCosts, costHeads, machineTypeRates, machineTypes } from '@/db/schema'
import { getCostingSettings } from '@/services/costingSettings'
import { withRate } from './machineCost'

/** A code from the company's machine types (machine_types) */
export type MachineType = string

export interface MachineTypeRate {
  machineType: MachineType
  /** The type's name as the company calls it */
  name: string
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
  machines: { id: string; code: string; name: string; rate: number; setupRate: number | null; breakdown?: MachineRateBreakdown }[]
}

/** What one machine's hour rate is made of (Machine Rates → per machine) */
export interface MachineRateBreakdown {
  running: number; depreciation: number; shopOverhead: number; computed: number
  /** The machine's own fixed hourly rate (wins over the computed one); null = computed is used */
  fixedRate: number | null
  productiveHoursPerMonth: number; utilizationPercent: number
  costs: { name: string; code: string; basis: string; amount: number; perHour: number }[]
}

const money = (v: number) => Math.round(v * 100) / 100

/** Hour rate of every active machine (own fixed rate, else calculated). */
export const activeMachineRates = async () => {
  const [{ defaultUtilizationPercent }, shopPerHour] = await Promise.all([getCostingSettings(), shopSharePerHour()])
  const rows = await db.select().from(machines).where(eq(machines.isActive, true))
  const ids = rows.map(m => m.id)
  const lines = ids.length
    ? await db
      .select({ machineId: machineCosts.machineId, amount: machineCosts.amount, basis: costHeads.basis, name: costHeads.name, code: costHeads.code })
      .from(machineCosts)
      .innerJoin(costHeads, eq(machineCosts.costHeadId, costHeads.id))
      .where(inArray(machineCosts.machineId, ids))
    : []
  const rates = rows.map(m => {
    const own = m.hourlyRate === null ? null : Number(m.hourlyRate)
    const { costs, rate: r } = withRate({ ...m, defaultUtilizationPercent }, lines.filter(l => l.machineId === m.id), shareFor(m, shopPerHour))
    const breakdown: MachineRateBreakdown = {
      running: r.running, depreciation: r.depreciation, shopOverhead: r.shopOverhead, computed: r.total, fixedRate: own,
      productiveHoursPerMonth: r.productiveHoursPerMonth, utilizationPercent: r.utilizationPercent,
      costs: costs.map(c => ({ name: c.name, code: c.code, basis: c.basis, amount: Number(c.amount), perHour: c.perHour })),
    }
    return { id: m.id, code: m.code, name: m.name, machineType: m.machineType, rate: own ?? r.total, setupRate: m.setupHourlyRate === null ? null : Number(m.setupHourlyRate), breakdown }
  })
  return rates
}

/** One row per machine type of the company, with the rate quotes will use. */
export const getMachineTypeRates = async (): Promise<MachineTypeRate[]> => {
  const [perMachine, fixed, types] = await Promise.all([
    activeMachineRates(),
    db.select({ machineType: machineTypeRates.machineType, hourlyRate: machineTypeRates.hourlyRate, setupHourlyRate: machineTypeRates.setupHourlyRate }).from(machineTypeRates),
    db.select({ code: machineTypes.code, name: machineTypes.name }).from(machineTypes).orderBy(asc(machineTypes.sortOrder), asc(machineTypes.name)),
  ])
  const num = (v: string | null | undefined) => (v === null || v === undefined ? null : Number(v))
  const fixedByType = new Map(fixed.map(f => [f.machineType, num(f.hourlyRate)]))
  const setupByType = new Map(fixed.map(f => [f.machineType, num(f.setupHourlyRate)]))
  const typeRates = types.map(({ code: machineType, name }): MachineTypeRate => {
    const ofType = perMachine.filter(m => m.machineType === machineType)
    const rated = ofType.filter(m => m.rate > 0)
    const averageRate = rated.length ? money(rated.reduce((s, m) => s + m.rate, 0) / rated.length) : null
    const fixedRate = fixedByType.get(machineType) ?? null
    const rate = fixedRate ?? averageRate
    return {
      machineType,
      name,
      rate,
      source: fixedRate !== null ? 'FIXED' : averageRate !== null ? 'AVERAGE' : 'NONE',
      averageRate,
      fixedRate,
      // Set on the type, else — when its machines have their own setup rates — their average (a machine without one
      // counts at its run rate), else null = setup at the run rate
      setupRate: setupByType.get(machineType) ?? (ofType.some(m => m.setupRate !== null) && rated.length
        ? money(rated.reduce((s, m) => s + (m.setupRate ?? m.rate), 0) / rated.length) : null),
      machineCount: ofType.length,
      unratedCount: ofType.length - rated.length,
      machines: ofType.map(({ id, code, name, rate: r, setupRate: sr, breakdown }) => ({ id, code, name, rate: r, setupRate: sr, breakdown })),
    }
  })
  return typeRates
}

/** One machine's own fixed run rate and setup rate (Machine Rates, per machine); null = worked out / run rate */
export const setMachineRates = async (id: string, hourlyRate: number | null, setupHourlyRate: number | null) => {
  const [m] = await db.update(machines).set({
    hourlyRate: hourlyRate === null ? null : String(hourlyRate),
    setupHourlyRate: setupHourlyRate === null ? null : String(setupHourlyRate),
  }).where(eq(machines.id, id)).returning({ id: machines.id, code: machines.code })
  return m ?? null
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
