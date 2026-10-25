import {
  pgTable, uuid, varchar, timestamp, pgEnum,
  numeric, integer, text, boolean, jsonb, index
} from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { employees, machines, shifts, operations, items, routingOperations } from './master.schema'
import { jobCards } from './production.schema'
import { users } from './auth.schema'

export const inspectionTypeEnum = pgEnum('inspection_type', ['FIRST_PIECE', 'PATROL', 'FINAL', 'INCOMING'])
export const inspectionStatusEnum = pgEnum('inspection_status', ['PENDING', 'APPROVED', 'REJECTED', 'CONDITIONAL'])
export const paramResultEnum = pgEnum('param_result', ['OK', 'NG', 'MARGINAL'])
export const dispositionEnum = pgEnum('disposition', ['SCRAP', 'REWORK', 'USE_AS_IS', 'RETURN_TO_VENDOR'])
export const capaStatusEnum = pgEnum('capa_status', ['OPEN', 'IN_PROGRESS', 'VERIFIED', 'CLOSED'])
export const fpaStatusEnum = pgEnum('fpa_status', ['PENDING', 'APPROVED', 'REJECTED'])

export const inspections = pgTable('inspections', {
  id: uuid('id').primaryKey().defaultRandom(),
  inspectionNo: varchar('inspection_no', { length: 50 }).notNull().unique(),
  jobCardId: uuid('job_card_id').notNull().references(() => jobCards.id),
  inspectionType: inspectionTypeEnum('inspection_type').notNull(),
  inspectorId: uuid('inspector_id').notNull().references(() => employees.id),
  status: inspectionStatusEnum('status').notNull().default('PENDING'),
  inspectedAt: timestamp('inspected_at'),
  notes: text('notes'),
}, (t) => ({
  jobIdx: index('inspections_job_idx').on(t.jobCardId),
  inspectorIdx: index('inspections_inspector_idx').on(t.inspectorId),
}))

export const inspectionParameters = pgTable('inspection_parameters', {
  id: uuid('id').primaryKey().defaultRandom(),
  inspectionId: uuid('inspection_id').notNull().references(() => inspections.id),
  parameterName: varchar('parameter_name', { length: 255 }).notNull(),
  nominalValue: numeric('nominal_value', { precision: 12, scale: 6 }),
  tolerancePlus: numeric('tolerance_plus', { precision: 12, scale: 6 }),
  toleranceMinus: numeric('tolerance_minus', { precision: 12, scale: 6 }),
  actualValue: numeric('actual_value', { precision: 12, scale: 6 }),
  result: paramResultEnum('result'),
  notes: text('notes'),
})

export const firstPieceApprovals = pgTable('first_piece_approvals', {
  id: uuid('id').primaryKey().defaultRandom(),
  jobCardId: uuid('job_card_id').notNull().references(() => jobCards.id),
  approvedBy: uuid('approved_by').references(() => employees.id),
  approvedAt: timestamp('approved_at'),
  status: fpaStatusEnum('status').notNull().default('PENDING'),
  rejectionReason: text('rejection_reason'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const ncr = pgTable('ncr', {
  id: uuid('id').primaryKey().defaultRandom(),
  ncrNo: varchar('ncr_no', { length: 50 }).notNull().unique(),
  jobCardId: uuid('job_card_id').references(() => jobCards.id),
  inspectionId: uuid('inspection_id').references(() => inspections.id),
  rejectReasonId: uuid('reject_reason_id'),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
  description: text('description'),
  disposition: dispositionEnum('disposition'),
  dispositionBy: uuid('disposition_by'),
  dispositionAt: timestamp('disposition_at'),
  capaId: uuid('capa_id'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const capa = pgTable('capa', {
  id: uuid('id').primaryKey().defaultRandom(),
  capaNo: varchar('capa_no', { length: 50 }).notNull().unique(),
  ncrId: uuid('ncr_id').references(() => ncr.id),
  complaintId: uuid('complaint_id'),
  rootCause: text('root_cause').notNull(),
  correctiveAction: text('corrective_action').notNull(),
  preventiveAction: text('preventive_action'),
  responsiblePersonId: uuid('responsible_person_id').references(() => employees.id),
  dueDate: timestamp('due_date'),
  status: capaStatusEnum('status').notNull().default('OPEN'),
  closedAt: timestamp('closed_at'),
  verifiedBy: uuid('verified_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

// ─── Setting Approval Report (F-QA-11) ────────────────────────────────────────

export const settingApprovalStatusEnum = pgEnum('setting_approval_status', [
  'PENDING', 'INSPECTOR_APPROVED', 'QUALITY_APPROVED', 'REJECTED',
])

export const settingApprovals = pgTable('setting_approvals', {
  id: uuid('id').primaryKey().defaultRandom(),
  approvalNo: varchar('approval_no', { length: 50 }).notNull().unique(),
  jobCardId: uuid('job_card_id').references(() => jobCards.id),
  // Item / routing step the report was filled from (prefill); item code / name below stay as printed
  itemId: uuid('item_id').references(() => items.id, { onDelete: 'set null' }),
  routingOperationId: uuid('routing_operation_id').references(() => routingOperations.id, { onDelete: 'set null' }),
  itemCode: varchar('item_code', { length: 100 }),
  itemName: varchar('item_name', { length: 255 }),
  partNo: varchar('part_no', { length: 100 }),
  material: varchar('material', { length: 255 }),
  heatNo: varchar('heat_no', { length: 100 }),
  lotNo: varchar('lot_no', { length: 100 }),
  machineId: uuid('machine_id').references(() => machines.id),
  operationId: uuid('operation_id').references(() => operations.id),
  operatorId: uuid('operator_id').references(() => employees.id),
  shiftId: uuid('shift_id').references(() => shifts.id),
  date: timestamp('date').notNull().defaultNow(),
  status: settingApprovalStatusEnum('status').notNull().default('PENDING'),
  inspectorId: uuid('inspector_id').references(() => employees.id),
  inspectorApprovedAt: timestamp('inspector_approved_at'),
  qualityId: uuid('quality_id').references(() => employees.id),
  qualityApprovedAt: timestamp('quality_approved_at'),
  rejectedBy: uuid('rejected_by').references(() => employees.id),
  rejectedAt: timestamp('rejected_at'),
  rejectionReason: text('rejection_reason'),
  // Login that approved / rejected — the name shown when that login has no employee record (e.g. Admin)
  inspectorUserId: uuid('inspector_user_id').references(() => users.id, { onDelete: 'set null' }),
  qualityUserId: uuid('quality_user_id').references(() => users.id, { onDelete: 'set null' }),
  rejectedByUserId: uuid('rejected_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  remarks: text('remarks'),
  /** The production task whose trial batch this report approves (null for a report filled by hand) */
  taskId: uuid('task_id'),
  /** Trial pieces the report covers, as piece ids */
  trialPieceIds: jsonb('trial_piece_ids').$type<string[]>(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  taskIdx: index('setting_approvals_task_idx').on(t.taskId),
}))

export const settingMachineParams = pgTable('setting_machine_params', {
  id: uuid('id').primaryKey().defaultRandom(),
  settingApprovalId: uuid('setting_approval_id').notNull().references(() => settingApprovals.id),
  seqNo: integer('seq_no').notNull(),
  tooling: varchar('tooling', { length: 255 }),
  rpm: varchar('rpm', { length: 50 }),
  feed: varchar('feed', { length: 50 }),
  coolantRatio: varchar('coolant_ratio', { length: 50 }),
  checkPressure: varchar('check_pressure', { length: 50 }),
  remarks: text('remarks'),
})

export const settingProductParams = pgTable('setting_product_params', {
  id: uuid('id').primaryKey().defaultRandom(),
  settingApprovalId: uuid('setting_approval_id').notNull().references(() => settingApprovals.id),
  seqNo: integer('seq_no').notNull(),
  productCharacteristic: varchar('product_characteristic', { length: 255 }),
  productSpecification: varchar('product_specification', { length: 255 }),
  toleranceUpperMm: numeric('tolerance_upper_mm', { precision: 12, scale: 6 }),
  toleranceLowerMm: numeric('tolerance_lower_mm', { precision: 12, scale: 6 }),
  instrument: varchar('instrument', { length: 255 }),
  observations: jsonb('observations').$type<(number | null)[]>(),
})

// ─── Relations ────────────────────────────────────────────────────────────────

export const inspectionsRelations = relations(inspections, ({ one, many }) => ({
  jobCard: one(jobCards, { fields: [inspections.jobCardId], references: [jobCards.id] }),
  inspector: one(employees, { fields: [inspections.inspectorId], references: [employees.id] }),
  parameters: many(inspectionParameters),
}))

export const settingApprovalsRelations = relations(settingApprovals, ({ one, many }) => ({
  jobCard: one(jobCards, { fields: [settingApprovals.jobCardId], references: [jobCards.id] }),
  machine: one(machines, { fields: [settingApprovals.machineId], references: [machines.id] }),
  operator: one(employees, { fields: [settingApprovals.operatorId], references: [employees.id] }),
  machineParams: many(settingMachineParams),
  productParams: many(settingProductParams),
}))

export type Inspection = typeof inspections.$inferSelect
export type Ncr = typeof ncr.$inferSelect
export type Capa = typeof capa.$inferSelect
export type SettingApproval = typeof settingApprovals.$inferSelect
