// Machine hour rate: running cost per hour (sum of cost heads) + depreciation per hour.
// Single source of truth for the rate shown on machine detail, the form preview and quoting.
//
// The rate is per PRODUCTIVE hour: available hours (shift × shifts × days) × utilization %.
// Costs that are paid whether the machine cuts or not (per-hour heads such as the operator, monthly /
// yearly heads, depreciation) are spread over productive hours; power (per kWh) is only drawn while
// running, so it stays per running hour.
import type { MachineRateInput, CostLineInput, MachineRate } from './master.types'

const DEFAULT_SHIFT_HOURS = 8
const DEFAULT_SHIFTS_PER_DAY = 1
const DEFAULT_WORKING_DAYS = 26
/** Shop default when a machine has no utilization and no setting overrides it */
export const DEFAULT_UTILIZATION_PERCENT = 80

const num = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

const numOrNull = (v: unknown): number | null =>
  v === null || v === undefined || v === '' ? null : num(v)

/** Rounds to paise so the API never sends 17-digit floats. */
const money = (v: number) => Math.round(v * 100) / 100

/** Available hours per month; blanks fall back to 8 h × 1 shift × 26 days. */
export const monthlyHours = (m: MachineRateInput): number =>
  (numOrNull(m.shiftCapacityHours) || DEFAULT_SHIFT_HOURS)
  * (numOrNull(m.shiftsPerDay) || DEFAULT_SHIFTS_PER_DAY)
  * (numOrNull(m.workingDaysPerMonth) || DEFAULT_WORKING_DAYS)

/** Utilization % in use: the machine's own, else the shop default (clamped to 1–100). */
export const utilizationPercent = (m: MachineRateInput): number => {
  const pct = numOrNull(m.utilizationPercent) ?? numOrNull(m.defaultUtilizationPercent) ?? DEFAULT_UTILIZATION_PERCENT
  return Math.min(Math.max(pct, 1), 100)
}

/** Productive hours per month = available hours × utilization. */
export const productiveHours = (m: MachineRateInput): number => monthlyHours(m) * (utilizationPercent(m) / 100)

/** Converts one cost line to ₹ per productive machine hour (unrounded). */
const rawLineCostPerHour = (line: CostLineInput, m: MachineRateInput): number => {
  const amount = num(line.amount)
  const share = utilizationPercent(m) / 100
  const hours = productiveHours(m)
  switch (line.basis) {
    case 'PER_HOUR': return amount / share
    case 'PER_KWH': return amount * num(m.energyRatingKw)  // full rated power
    case 'PER_MONTH': return amount / hours
    case 'PER_YEAR': return amount / (hours * 12)
    default: return 0
  }
}

export const lineCostPerHour = (line: CostLineInput, m: MachineRateInput): number =>
  money(rawLineCostPerHour(line, m))

/** Depreciation per productive hour: straight line over useful life, else the yearly rate %. */
const rawDepreciationPerHour = (m: MachineRateInput): number => {
  const capital = num(m.purchaseCost) + num(m.installationCost)
  const yearlyHours = productiveHours(m) * 12
  const life = numOrNull(m.usefulLifeYears)
  if (life && life > 0) return Math.max(capital - num(m.salvageValue), 0) / (life * yearlyHours)
  const rate = numOrNull(m.depreciationRate)
  return rate ? (capital * rate) / 100 / yearlyHours : 0
}

export const depreciationPerHour = (m: MachineRateInput): number => money(rawDepreciationPerHour(m))

/**
 * `shopPerHour`: the machine's share of the shop's fixed costs (Finance → Shop costs) per productive hour, when the
 * company applies shop cost to machine rates (services/shopOverhead.ts machineShopShare); 0 otherwise.
 */
export const machineHourRate = (m: MachineRateInput, lines: CostLineInput[], shopPerHour = 0): MachineRate => {
  const running = lines.reduce((sum, l) => sum + rawLineCostPerHour(l, m), 0)
  const depreciation = rawDepreciationPerHour(m)
  const rate = {
    running: money(running),
    depreciation: money(depreciation),
    shopOverhead: money(shopPerHour),
    total: money(running + depreciation + shopPerHour),
    hoursPerMonth: monthlyHours(m),
    utilizationPercent: utilizationPercent(m),
    productiveHoursPerMonth: money(productiveHours(m)),
  }
  return rate
}

/**
 * Rounds each line to paise so the lines add up exactly to `total` (already rounded from the raw sum):
 * the paise lost or gained by rounding the lines one by one go to the lines nearest to the next paisa
 * (largest remainder). The total itself — what quoting uses — is not changed.
 */
const apportion = (raw: number[], total: number): number[] => {
  const cents = raw.map(v => Math.round(v * 100))
  let diff = Math.round(total * 100) - cents.reduce((s, c) => s + c, 0)
  if (!diff || !raw.length) return cents.map(c => c / 100)
  const remainder = raw.map((v, i) => v * 100 - cents[i])
  // Short of the total: bump the lines that were rounded down the most; over it: trim those rounded up the most
  const order = raw.map((_, i) => i).sort((a, b) => diff > 0 ? remainder[b] - remainder[a] : remainder[a] - remainder[b])
  for (let k = 0; diff !== 0; k = (k + 1) % order.length) {
    cents[order[k]] += Math.sign(diff)
    diff -= Math.sign(diff)
  }
  return cents.map(c => c / 100)
}

/** Adds `perHour` to every cost line and returns the machine-level breakdown. */
export const withRate = <L extends CostLineInput>(m: MachineRateInput, lines: L[], shopPerHour = 0) => {
  const rate = machineHourRate(m, lines, shopPerHour)
  // The breakdown shown on the machine adds up to the running cost shown with it
  const perHour = apportion(lines.map(l => rawLineCostPerHour(l, m)), rate.running)
  const costs = lines.map((l, i) => ({ ...l, perHour: perHour[i] }))
  return { costs, rate }
}
