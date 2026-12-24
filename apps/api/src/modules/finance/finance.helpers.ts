// Shared helpers for the finance controllers: rounding, optional-condition WHERE, invoice balance SQL.
import { and, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { invoices } from '@/db/schema'

export const round2 = (n: number) => Math.round(n * 100) / 100
export const whereOf = (conditions: (SQL | undefined)[]) => {
  const c = conditions.filter((x): x is SQL => !!x)
  return c.length ? and(...c) : undefined
}

/** What the customer still owes: issued credit notes and credit used on it lower it like payments do (billMoney.ts) */
export const balanceSql = sql`(${invoices.totalAmount} - ${invoices.paidAmount} - ${invoices.creditedAmount} - ${invoices.adjustedAmount})`
