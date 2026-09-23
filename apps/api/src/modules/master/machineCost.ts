// Machine hour rate: running cost per hour (sum of cost heads) + depreciation per hour.
// Single source of truth for the rate shown on machine detail, the form preview and quoting.
import type { MachineRateInput, CostLineInput, MachineRate } from './master.types'

const DEFAULT_SHIFT_HOURS = 8
const DEFAULT_SHIFTS_PER_DAY = 1
const DEFAULT_WORKING_DAYS = 26

const num = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

const numOrNull = (v: unknown): number | null =>
  v === null || v === undefined || v === '' ? null : num(v)

/** Rounds to paise so the API never sends 17-digit floats. */
const money = (v: number) => Math.round(v * 100) / 100

/** Productive hours per month; blanks fall back to 8 h × 1 shift × 26 days. */
export const monthlyHours = (m: MachineRateInput): number =>
  (numOrNull(m.shiftCapacityHours) || DEFAULT_SHIFT_HOURS)
  * (numOrNull(m.shiftsPerDay) || DEFAULT_SHIFTS_PER_DAY)
  * (numOrNull(m.workingDaysPerMonth) || DEFAULT_WORKING_DAYS)

/** Converts one cost line to ₹ per machine hour (unrounded). */
const rawLineCostPerHour = (line: CostLineInput, m: MachineRateInput): number => {
  const amount = num(line.amount)
  const hours = monthlyHours(m)
  switch (line.basis) {
    case 'PER_HOUR': return amount
    case 'PER_KWH': return amount * num(m.energyRatingKw) * ((numOrNull(m.avgLoadPercent) ?? 100) / 100)
    case 'PER_MONTH': return amount / hours
    case 'PER_YEAR': return amount / (hours * 12)
    default: return 0
  }
}

export const lineCostPerHour = (line: CostLineInput, m: MachineRateInput): number =>
  money(rawLineCostPerHour(line, m))

/** Depreciation per hour: straight line over useful life, else the yearly rate %. */
const rawDepreciationPerHour = (m: MachineRateInput): number => {
  const capital = num(m.purchaseCost) + num(m.installationCost)
  const yearlyHours = monthlyHours(m) * 12
  const life = numOrNull(m.usefulLifeYears)
  if (life && life > 0) return Math.max(capital - num(m.salvageValue), 0) / (life * yearlyHours)
  const rate = numOrNull(m.depreciationRate)
  return rate ? (capital * rate) / 100 / yearlyHours : 0
}

export const depreciationPerHour = (m: MachineRateInput): number => money(rawDepreciationPerHour(m))

export const machineHourRate = (m: MachineRateInput, lines: CostLineInput[]): MachineRate => {
  const running = lines.reduce((sum, l) => sum + rawLineCostPerHour(l, m), 0)
  const depreciation = rawDepreciationPerHour(m)
  return {
    running: money(running),
    depreciation: money(depreciation),
    total: money(running + depreciation),
    hoursPerMonth: monthlyHours(m),
  }
}

/** Adds `perHour` to every cost line and returns the machine-level breakdown. */
export const withRate = <L extends CostLineInput>(m: MachineRateInput, lines: L[]) => {
  const costs = lines.map(l => ({ ...l, perHour: lineCostPerHour(l, m) }))
  const rate = machineHourRate(m, lines)
  return { costs, rate }
}
