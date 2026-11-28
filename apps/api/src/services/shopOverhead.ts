// Shop costs (Finance → Shop costs) turned into rates: what running the shop costs per month, day, hour and
// minute, and per productive machine hour. The shop earns through machine time, so this per-hour share is part of
// the hour rate of every machine that carries shop cost (machines.carries_shop_cost) — quotes charge it through the
// machine time of a part, never as a separate overhead.
import { and, asc, eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { machines, shopCosts } from '@/db/schema'
import { productiveHours } from '@/modules/master/machineCost'
import { getCostingSettings } from './costingSettings'

export const SHOP_COST_CATEGORIES = [
  'SALARY', 'RENT', 'ELECTRICITY', 'INTEREST', 'INSURANCE', 'MAINTENANCE', 'ADMIN', 'TRANSPORT', 'OTHER',
] as const
export const SHOP_COST_FREQUENCIES = ['DAILY', 'MONTHLY', 'YEARLY'] as const
export type ShopCostFrequency = (typeof SHOP_COST_FREQUENCIES)[number]

const round = (v: number, dp = 2) => Math.round(v * 10 ** dp) / 10 ** dp

/** One cost line as ₹ per month. */
export const monthlyAmount = (amount: number, frequency: string, workingDaysPerMonth: number) =>
  frequency === 'DAILY' ? amount * workingDaysPerMonth : frequency === 'YEARLY' ? amount / 12 : amount

export interface ShopOverhead {
  workingDaysPerMonth: number
  hoursPerDay: number
  monthly: number
  yearly: number
  perDay: number
  /** Per hour the shop is open (calendar) */
  perHour: number
  perMinute: number
  /** Productive hours a month of the active machines that carry shop cost (their shifts × utilization) */
  machineHoursPerMonth: number
  machineCount: number
  /** Shop cost per productive hour of a carrying machine (added to its hour rate); null without such machines */
  perMachineHour: number | null
  perMachineMinute: number | null
  byCategory: { category: string; monthly: number; count: number }[]
}

export const shopOverhead = async (): Promise<ShopOverhead> => {
  const [settings, costs, activeMachines] = await Promise.all([
    getCostingSettings(),
    db.select({ category: shopCosts.category, amount: shopCosts.amount, frequency: shopCosts.frequency })
      .from(shopCosts).where(eq(shopCosts.isActive, true)),
    // Compressors, welding sets… that do not carry shop cost leave it to the other machines
    db.select().from(machines).where(and(eq(machines.isActive, true), eq(machines.carriesShopCost, true))).orderBy(asc(machines.code)),
  ])
  const days = settings.shopWorkingDaysPerMonth > 0 ? settings.shopWorkingDaysPerMonth : 26
  const hours = settings.shopHoursPerDay > 0 ? settings.shopHoursPerDay : 8

  const byCat = new Map<string, { monthly: number; count: number }>()
  let monthly = 0
  for (const c of costs) {
    const m = monthlyAmount(Number(c.amount), c.frequency, days)
    monthly += m
    const cur = byCat.get(c.category) ?? { monthly: 0, count: 0 }
    byCat.set(c.category, { monthly: cur.monthly + m, count: cur.count + 1 })
  }
  const machineHours = activeMachines.reduce(
    (s, m) => s + productiveHours({ ...m, defaultUtilizationPercent: settings.defaultUtilizationPercent }), 0)
  const perDay = monthly / days
  const perMachineHour = machineHours > 0 ? monthly / machineHours : null

  return {
    workingDaysPerMonth: days,
    hoursPerDay: hours,
    monthly: round(monthly),
    yearly: round(monthly * 12),
    perDay: round(perDay),
    perHour: round(perDay / hours),
    perMinute: round(perDay / hours / 60, 4),
    machineHoursPerMonth: round(machineHours, 1),
    machineCount: activeMachines.length,
    perMachineHour: perMachineHour === null ? null : round(perMachineHour),
    perMachineMinute: perMachineHour === null ? null : round(perMachineHour / 60, 4),
    byCategory: [...byCat.entries()].map(([category, v]) => ({ category, monthly: round(v.monthly), count: v.count }))
      .sort((a, b) => b.monthly - a.monthly),
  }
}

/** What a machine that carries shop cost adds to its hour rate (₹ per productive hour); 0 when nothing to spread */
export const shopSharePerHour = async (): Promise<number> => (await shopOverhead()).perMachineHour ?? 0

/** The share for one machine: only machines that carry shop cost get it */
export const shareFor = (m: { carriesShopCost?: boolean | null }, perHour: number) => (m.carriesShopCost === false ? 0 : perHour)
