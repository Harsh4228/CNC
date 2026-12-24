// The WhatsApp alerts themselves (texts and who gets them). Sending, settings and the once-only rule: ./whatsapp.ts.
// - Breakdown → maintenance numbers (else the owners), right after it is reported.
// - Dispatch → the customer's phone, when goods are dispatched.
// - Payment reminder → the customer, from N days after the due date, at most once a week per invoice.
// - Daily summary → the owners, once a day after the chosen hour (plant clock).
// Scheduled alerts run every 15 minutes for every company with the module on (startWhatsAppJobs at boot).
import { and, eq, gte, inArray, lt, notInArray, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  machines, dispatchNotes, dispatchItems, vendors, invoices, pieceLogs, maintenanceTickets,
} from '@/db/schema'
import { activeTenants } from '@/platform/registry'
import { runInTenant } from '@/platform/context'
import { getTenantSettings } from '@/modules/admin/tenantSettings'
import { plantTimeZone } from '@/modules/reports/shiftReports'
import { dateInZone, zonedToUtc, addDays } from '@/modules/reports/shiftTime'
import { loadWhatsAppSettings, queueWhatsApp, sendWhatsApp, whatsappModuleOn } from './whatsapp'
import { refreshCompanyTimeZone } from './companyClock'

const inr = (v: number) => `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.round(v))}`
const companyName = async () => (await getTenantSettings()).company_name || 'your supplier'
const plantClock = (d: Date) => new Intl.DateTimeFormat('en-IN', { timeZone: plantTimeZone(), day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d)

export const alertBreakdown = async (b: { machineId: string; refNo: string; ticketId?: string | null }) => {
  if (!whatsappModuleOn()) return
  const s = await loadWhatsAppSettings()
  const [m] = await db.select({ name: machines.name, code: machines.code }).from(machines).where(eq(machines.id, b.machineId)).limit(1)
  const [t] = b.ticketId ? await db.select({ no: maintenanceTickets.ticketNo }).from(maintenanceTickets).where(eq(maintenanceTickets.id, b.ticketId)).limit(1) : []
  queueWhatsApp({
    event: 'breakdown',
    phones: s.maintenancePhones.length ? s.maintenancePhones : s.ownerPhones,
    params: [await companyName(), m ? `${m.code} ${m.name}` : 'A machine', plantClock(new Date()), [b.refNo, t?.no].filter(Boolean).join(' / ')],
    dedupeKey: `breakdown:${b.ticketId ?? `${b.machineId}:${Math.floor(Date.now() / 60_000)}`}`,
  })
}

export const alertDispatch = async (dnId: string) => {
  if (!whatsappModuleOn()) return
  const [dn] = await db.select({ dnNo: dispatchNotes.dnNo, vehicleNo: dispatchNotes.vehicleNo, customerName: vendors.name, phone: vendors.phone })
    .from(dispatchNotes).innerJoin(vendors, eq(dispatchNotes.customerId, vendors.id)).where(eq(dispatchNotes.id, dnId)).limit(1)
  if (!dn?.phone) return
  const [items] = await db.select({ lines: sql<number>`count(*)::int`, qty: sql<string>`coalesce(sum(${dispatchItems.qty}), 0)` }).from(dispatchItems).where(eq(dispatchItems.dnId, dnId))
  queueWhatsApp({
    event: 'dispatch', phones: [dn.phone],
    params: [dn.customerName, await companyName(), dn.dnNo, `${Number(items?.qty ?? 0)} pcs in ${items?.lines ?? 0} line(s)`, dn.vehicleNo ?? 'our vehicle'],
    dedupeKey: `dispatch:${dnId}`,
  })
}

/** ISO week number, so a reminder goes at most once a week */
const isoWeek = (d: Date) => {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7))
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
  return `${t.getUTCFullYear()}-W${Math.ceil(((t.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7)}`
}

/** Reminders and the daily summary of the current company; returns how many messages were attempted */
export const runScheduledAlerts = async (now = new Date()) => {
  if (!whatsappModuleOn()) return 0
  const s = await loadWhatsAppSettings()
  if (!s.enabled) return 0
  const tz = plantTimeZone()
  const company = await companyName()
  let sent = 0

  if (s.events.paymentReminder) {
    const due = new Date(now.getTime() - s.reminderAfterDays * 86_400_000)
    const rows = await db.select({
      id: invoices.id, invNo: invoices.invNo, dueDate: invoices.dueDate, total: invoices.totalAmount, paid: invoices.paidAmount,
      credited: invoices.creditedAmount, adjusted: invoices.adjustedAmount, customerName: vendors.name, phone: vendors.phone,
    }).from(invoices).innerJoin(vendors, eq(invoices.customerId, vendors.id))
      .where(and(notInArray(invoices.status, ['DRAFT', 'PAID', 'CANCELLED']), lt(invoices.dueDate, due)))
      .limit(500)
    for (const r of rows) {
      const owed = Number(r.total) - Number(r.paid) - Number(r.credited) - Number(r.adjusted)
      if (owed < 1 || !r.phone || !r.dueDate) continue
      sent += (await sendWhatsApp({
        event: 'paymentReminder', phones: [r.phone],
        params: [r.customerName, company, r.invNo, inr(owed), dateInZone(r.dueDate.getTime(), tz)],
        dedupeKey: `pay:${r.id}:${isoWeek(now)}`,
      })).length
    }
  }

  const today = dateInZone(now.getTime(), tz)
  if (s.events.dailySummary && s.ownerPhones.length && now.getTime() >= zonedToUtc(today, `${String(s.summaryHour).padStart(2, '0')}:00`, tz)) {
    const from = new Date(zonedToUtc(today, '00:00', tz))
    const to = new Date(zonedToUtc(addDays(today, 1), '00:00', tz))
    const [pcs] = await db.select({ good: sql<string>`coalesce(sum(${pieceLogs.goodQty}), 0)`, rej: sql<string>`coalesce(sum(${pieceLogs.rejectQty}), 0)` })
      .from(pieceLogs).where(and(gte(pieceLogs.loggedAt, from), lt(pieceLogs.loggedAt, to)))
    const [dn] = await db.select({ n: sql<number>`count(*)::int` }).from(dispatchNotes)
      .where(and(gte(dispatchNotes.dispatchDate, from), lt(dispatchNotes.dispatchDate, to), inArray(dispatchNotes.status, ['DISPATCHED', 'DELIVERED'])))
    const [bd] = await db.select({ n: sql<number>`count(*)::int` }).from(machines).where(eq(machines.currentStatus, 'BREAKDOWN'))
    const [od] = await db.select({ amt: sql<string>`coalesce(sum(greatest(${invoices.totalAmount} - ${invoices.paidAmount} - ${invoices.creditedAmount} - ${invoices.adjustedAmount}, 0)), 0)` })
      .from(invoices).where(and(notInArray(invoices.status, ['DRAFT', 'PAID', 'CANCELLED']), lt(invoices.dueDate, now)))
    sent += (await sendWhatsApp({
      event: 'dailySummary', phones: s.ownerPhones,
      params: [company, today, String(Math.round(Number(pcs?.good ?? 0))), String(Math.round(Number(pcs?.rej ?? 0))), String(dn?.n ?? 0), String(bd?.n ?? 0), inr(Number(od?.amt ?? 0))],
      dedupeKey: `summary:${today}`,
    })).length
  }
  return sent
}

/** Every 15 minutes, every company in turn (its own database); one broken company never stops the others */
export const startWhatsAppJobs = (): (() => void) => {
  let running = false
  const sweep = async () => {
    if (running) return
    running = true
    try {
      for (const tenant of await activeTenants()) {
        if (!tenant.modules.has('whatsapp')) continue
        try { await runInTenant(tenant, async () => { await refreshCompanyTimeZone(); await runScheduledAlerts() }) } catch (err) { console.error(`[whatsapp] alerts of ${tenant.slug} failed:`, err) }
      }
    } catch (err) {
      console.error('[whatsapp] listing companies failed:', err)
    } finally { running = false }
  }
  const timer = setInterval(() => { void sweep() }, 15 * 60_000)
  const first = setTimeout(() => { void sweep() }, 60_000)
  return () => { clearInterval(timer); clearTimeout(first) }
}
