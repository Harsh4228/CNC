// dispatch module types: row status types plus the column projections returned by writes.
// Projections are runtime objects (Drizzle column refs), so this is a .ts file, not a .d.ts.
import { finishedGoods, dispatchNotes, invoices } from '@/db/schema'

export type FgStatus = typeof finishedGoods.$inferSelect['status']
export type DnStatus = typeof dispatchNotes.$inferSelect['status']
export type InvoiceStatus = typeof invoices.$inferSelect['status']

export const invoiceRef = { id: invoices.id, invNo: invoices.invNo, status: invoices.status, totalAmount: invoices.totalAmount }
export const dnRef = { id: dispatchNotes.id, dnNo: dispatchNotes.dnNo, status: dispatchNotes.status }
