// Material requests: an operator asks stores for material for one of their tasks; stores / admin edits the
// request if needed and issues it (stock comes out of the lots then) or rejects it with a reason.
import { pgTable, uuid, varchar, timestamp, pgEnum, numeric, text, index } from 'drizzle-orm/pg-core'
import { materials, employees } from './master.schema'
import { users } from './auth.schema'
import { workOrders, jobCards } from './production.schema'
import { materialLots, materialIssues } from './stores.schema'
import { lotTasks } from './traceability.schema'

export const materialRequestStatusEnum = pgEnum('material_request_status', ['PENDING', 'ISSUED', 'REJECTED', 'CANCELLED'])

export const materialRequests = pgTable('material_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** MR-26-00012 */
  requestNo: varchar('request_no', { length: 50 }).notNull().unique(),
  /** The operator's task the material is for (its operation = job card is what the issue is booked against) */
  taskId: uuid('task_id').references(() => lotTasks.id, { onDelete: 'set null' }),
  jobCardId: uuid('job_card_id').notNull().references(() => jobCards.id, { onDelete: 'cascade' }),
  woId: uuid('wo_id').notNull().references(() => workOrders.id),
  materialId: uuid('material_id').notNull().references(() => materials.id),
  qtyRequested: numeric('qty_requested', { precision: 12, scale: 3 }).notNull(),
  /** SHORTAGE | BREAKAGE | EXTRA | NEW_JOB | OTHER */
  reason: varchar('reason', { length: 30 }).notNull(),
  notes: text('notes'),
  status: materialRequestStatusEnum('status').notNull().default('PENDING'),
  requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
  requestedByEmployee: uuid('requested_by_employee').references(() => employees.id, { onDelete: 'set null' }),
  requestedAt: timestamp('requested_at').notNull().defaultNow(),
  // Filled when stores decides
  /** Stores may change the material (e.g. an equivalent grade) and the quantity before issuing */
  issuedMaterialId: uuid('issued_material_id').references(() => materials.id),
  qtyIssued: numeric('qty_issued', { precision: 12, scale: 3 }),
  issuedLotId: uuid('issued_lot_id').references(() => materialLots.id),
  issueId: uuid('issue_id').references(() => materialIssues.id, { onDelete: 'set null' }),
  decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'set null' }),
  decidedAt: timestamp('decided_at'),
  decisionNote: text('decision_note'),
}, (t) => ({
  statusIdx: index('material_requests_status_idx').on(t.status, t.requestedAt),
  employeeIdx: index('material_requests_employee_idx').on(t.requestedByEmployee),
  taskIdx: index('material_requests_task_idx').on(t.taskId),
  jobCardIdx: index('material_requests_job_card_idx').on(t.jobCardId),
}))
