import {
  pgTable, uuid, varchar, boolean, timestamp, pgEnum,
  integer, numeric, text, time, json, jsonb, unique, uniqueIndex, index, type AnyPgColumn,
} from 'drizzle-orm/pg-core'
import { relations, sql } from 'drizzle-orm'

export const vendorTypeEnum = pgEnum('vendor_type', ['MATERIAL', 'SERVICE', 'BOTH'])
/** The machine types every company starts with (migration 0075 seeds them); each company adds or removes its own */
export const DEFAULT_MACHINE_TYPES = [
  'VMC', 'HMC', 'VTL', 'LATHE', 'TURNING_CENTER', 'TURN_MILL', 'MILLING', 'BORING',
  'DRILLING', 'TAPPING', 'GRINDING', 'EDM', 'WIRE_CUT', 'SAWING', 'WELDING', 'INSPECTION', 'OTHER',
] as const
export const machineControlTypeEnum = pgEnum('machine_control_type', ['CNC', 'CONVENTIONAL', 'SEMI_AUTOMATIC', 'MANUAL'])
export const costHeadCategoryEnum = pgEnum('cost_head_category', ['ENERGY', 'MAINTENANCE', 'LUBRICATION', 'CONSUMABLE', 'LABOUR', 'OVERHEAD', 'INSURANCE', 'OTHER'])
export const costBasisEnum = pgEnum('cost_basis', ['PER_HOUR', 'PER_KWH', 'PER_MONTH', 'PER_YEAR'])
export const machineStatusEnum = pgEnum('machine_status', ['RUNNING', 'IDLE', 'BREAKDOWN', 'MAINTENANCE', 'OFFLINE'])
export const operationTypeEnum = pgEnum('operation_type', ['MACHINING', 'INSPECTION', 'QUALITY_CHECK', 'EXTERNAL', 'DEBURRING', 'ASSEMBLY'])
export const materialTypeEnum = pgEnum('material_type', ['RAW_MATERIAL', 'CONSUMABLE', 'SPARE_PART'])
export const materialOwnerEnum = pgEnum('material_owner', ['OWN', 'CUSTOMER'])
// IN_HOUSE (GJ-1001…): made from the shop's own material. JOB_WORK (GJ-101…): the customer supplies the material, the shop only machines it.
export const itemTypeEnum = pgEnum('item_type', ['IN_HOUSE', 'JOB_WORK'])
// How an item starts: cut from the shop's bar, or a part that arrives ready to machine (a bought casting / blank).
// A job-work item always starts from the customer's part. Not set = decided per batch, as before this existed.
export const itemStartFromEnum = pgEnum('item_start_from', ['BAR', 'BOUGHT', 'CUSTOMER'])
export const toolLifeUnitEnum = pgEnum('tool_life_unit', ['HOURS', 'PIECES'])
export const calibrationStatusEnum = pgEnum('calibration_status', ['VALID', 'OVERDUE', 'IN_CALIBRATION'])

// One list of business parties: the firms we sell to (customers) and the firms we buy from (vendors) are the
// same table since 0074 — a firm that is both is one record. Every customerId and vendorId points here.
export const vendors = pgTable('vendors', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  contactPerson: varchar('contact_person', { length: 255 }),
  phone: varchar('phone', { length: 20 }),
  email: varchar('email', { length: 255 }),
  address: text('address'),
  city: varchar('city', { length: 100 }),
  state: varchar('state', { length: 100 }),
  /** 6-digit PIN code: needed on e-invoices and e-way bills */
  pincode: varchar('pincode', { length: 6 }),
  gstNumber: varchar('gst_number', { length: 20 }),
  /** Short code of the firm (e.g. TATA, GLB): used in its document / part numbers wherever wanted */
  prefix: varchar('prefix', { length: 10 }),
  /** What we buy from them (purchase orders filter on it); a firm we only sell to is BOTH */
  vendorType: vendorTypeEnum('vendor_type').notNull().default('BOTH'),
  rating: integer('rating'),
  leadTimeDays: integer('lead_time_days'),
  paymentTerms: varchar('payment_terms', { length: 100 }),
  /** Days they have to pay our invoices */
  creditTermsDays: integer('credit_terms_days').notNull().default(30),
  isActive: boolean('is_active').notNull().default(true),
  notes: text('notes'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

export const shifts = pgTable('shifts', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 100 }).notNull(),
  startTime: time('start_time').notNull(),
  endTime: time('end_time').notNull(),
  breakMinutes: integer('break_minutes').notNull().default(0),
  /** Scheduled break window (wall clock). On a night shift it is the first occurrence after the shift starts. */
  breakStart: time('break_start'),
  breakEnd: time('break_end'),
  isActive: boolean('is_active').notNull().default(true),
})

// Machine types of this company (Master → Machines → Machine types): the code is stored on machines, routing steps
// and type rates; the name is what the screens show. A type in use cannot be removed.
export const machineTypes = pgTable('machine_types', {
  code: varchar('code', { length: 30 }).primaryKey(),
  name: varchar('name', { length: 60 }).notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const machines = pgTable('machines', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  machineType: varchar('machine_type', { length: 30 }).notNull().references(() => machineTypes.code),
  controlType: machineControlTypeEnum('control_type').notNull().default('CNC'),
  controllerMake: varchar('controller_make', { length: 100 }),
  manufacturer: varchar('manufacturer', { length: 255 }),
  model: varchar('model', { length: 255 }),
  serialNo: varchar('serial_no', { length: 100 }),
  yearOfManufacture: integer('year_of_manufacture'),
  capacityJson: json('capacity_json'),
  location: varchar('location', { length: 255 }),
  shiftCapacityHours: numeric('shift_capacity_hours', { precision: 5, scale: 2 }),
  shiftsPerDay: integer('shifts_per_day'),
  workingDaysPerMonth: integer('working_days_per_month'),
  currentStatus: machineStatusEnum('current_status').notNull().default('IDLE'),
  purchaseDate: timestamp('purchase_date'),
  installationDate: timestamp('installation_date'),
  warrantyExpiry: timestamp('warranty_expiry'),
  amcExpiry: timestamp('amc_expiry'),
  depreciationRate: numeric('depreciation_rate', { precision: 5, scale: 2 }),
  energyRatingKw: numeric('energy_rating_kw', { precision: 8, scale: 2 }),

  // Technical specification
  numberOfAxes: integer('number_of_axes'),
  spindleMaxRpm: integer('spindle_max_rpm'),
  spindlePowerKw: numeric('spindle_power_kw', { precision: 8, scale: 2 }),
  toolMagazineCapacity: integer('tool_magazine_capacity'),
  xTravelMm: numeric('x_travel_mm', { precision: 10, scale: 2 }),
  yTravelMm: numeric('y_travel_mm', { precision: 10, scale: 2 }),
  zTravelMm: numeric('z_travel_mm', { precision: 10, scale: 2 }),
  tableSize: varchar('table_size', { length: 100 }),
  maxJobWeightKg: numeric('max_job_weight_kg', { precision: 10, scale: 2 }),
  maxTurningDiaMm: numeric('max_turning_dia_mm', { precision: 10, scale: 2 }),

  // Asset value (one-time). Recurring charges live in machine_costs against cost_heads.
  purchaseCost: numeric('purchase_cost', { precision: 14, scale: 2 }).notNull().default('0'),
  installationCost: numeric('installation_cost', { precision: 14, scale: 2 }).notNull().default('0'),
  usefulLifeYears: integer('useful_life_years'),
  salvageValue: numeric('salvage_value', { precision: 14, scale: 2 }).notNull().default('0'),
  // Share of rated kW actually drawn; used with PER_KWH cost heads
  avgLoadPercent: numeric('avg_load_percent', { precision: 5, scale: 2 }),
  // Productive share of available hours (setups, waiting, breakdowns excluded); null = shop default (80%)
  utilizationPercent: numeric('utilization_percent', { precision: 5, scale: 2 }),
  // Fixed rate charged to customers; null = use the computed machine hour rate
  hourlyRate: numeric('hourly_rate', { precision: 10, scale: 2 }),
  // This machine's rate for setup time; null = its machine type's setup rate, else its run rate
  setupHourlyRate: numeric('setup_hourly_rate', { precision: 10, scale: 2 }),
  /**
   * Carries a share of the shop's fixed costs (Finance → Shop costs) in its hour rate. Off for helpers that do not
   * earn by the hour on their own (compressor, welding set…): the shop cost is then spread over the other machines.
   */
  carriesShopCost: boolean('carries_shop_cost').notNull().default(true),

  notes: text('notes'),
  isActive: boolean('is_active').notNull().default(true),
  tabletPin: varchar('tablet_pin', { length: 60 }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const employees = pgTable('employees', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  userId: uuid('user_id'),
  department: varchar('department', { length: 100 }),
  designation: varchar('designation', { length: 100 }),
  shiftId: uuid('shift_id').references(() => shifts.id),
  dateOfJoining: timestamp('date_of_joining'),
  phone: varchar('phone', { length: 20 }),
  email: varchar('email', { length: 255 }),
  aadharNo: varchar('aadhar_no', { length: 20 }),
  bankAccount: varchar('bank_account', { length: 50 }),
  ifsc: varchar('ifsc', { length: 20 }),
  isActive: boolean('is_active').notNull().default(true),
  /** Soft delete: hidden from lists and pickers, history kept (attendance, salary, jobs); restore clears it */
  deletedAt: timestamp('deleted_at'),
  deletedBy: uuid('deleted_by'),
  tabletPin: varchar('tablet_pin', { length: 60 }),
  /** The person's number on the attendance (biometric) machine, when it differs from the employee code */
  biometricId: varchar('biometric_id', { length: 30 }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  biometricIdUq: uniqueIndex('employees_biometric_id_uq').on(t.biometricId).where(sql`${t.biometricId} is not null`),
}))

export const employeeCertifications = pgTable('employee_certifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  employeeId: uuid('employee_id').notNull().references(() => employees.id),
  machineId: uuid('machine_id').references(() => machines.id),
  operationId: uuid('operation_id'),
  certifiedAt: timestamp('certified_at').notNull(),
  expiryDate: timestamp('expiry_date'),
  notes: text('notes'),
})

export const machinePmSchedules = pgTable('machine_pm_schedules', {
  id: uuid('id').primaryKey().defaultRandom(),
  machineId: uuid('machine_id').notNull().references(() => machines.id),
  pmType: varchar('pm_type', { length: 100 }).notNull(),
  /** DAYS: every frequencyDays calendar days · RUNNING_HOURS: every frequencyHours hours the machine ran (pmHours.ts) */
  basis: varchar('basis', { length: 20 }).notNull().default('DAYS'),
  frequencyDays: integer('frequency_days').notNull(),
  frequencyHours: integer('frequency_hours'),
  lastDoneAt: timestamp('last_done_at'),
  nextDueAt: timestamp('next_due_at'),
  checklistJson: json('checklist_json'),
  isActive: boolean('is_active').notNull().default(true),
  /** Running-hours schedules never done count the machine's hours from here */
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

// Quoting rate per machine type (routing steps name a type, not a machine). Without a row the rate is
// the average of the active machines of that type; a row fixes it.
export const machineTypeRates = pgTable('machine_type_rates', {
  machineType: varchar('machine_type', { length: 30 }).primaryKey().references(() => machineTypes.code, { onDelete: 'cascade' }),
  // Fixed run rate; null = the average of the type's machines
  hourlyRate: numeric('hourly_rate', { precision: 10, scale: 2 }),
  // Rate for setup time; null = the same rate as running
  setupHourlyRate: numeric('setup_hourly_rate', { precision: 10, scale: 2 }),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

export const costHeads = pgTable('cost_heads', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  category: costHeadCategoryEnum('category').notNull(),
  basis: costBasisEnum('basis').notNull(),
  defaultAmount: numeric('default_amount', { precision: 12, scale: 2 }).notNull().default('0'),
  description: text('description'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const machineCosts = pgTable('machine_costs', {
  id: uuid('id').primaryKey().defaultRandom(),
  machineId: uuid('machine_id').notNull().references(() => machines.id, { onDelete: 'cascade' }),
  costHeadId: uuid('cost_head_id').notNull().references(() => costHeads.id),
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull().default('0'),
  notes: text('notes'),
}, (t) => ({
  machineCostHeadUnique: unique('machine_costs_machine_cost_head_unique').on(t.machineId, t.costHeadId),
}))

export const items = pgTable('items', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  // Fixed when the item is created (the number series follows it); items made before it existed are IN_HOUSE
  itemType: itemTypeEnum('item_type').notNull().default('IN_HOUSE'),
  startFrom: itemStartFromEnum('start_from'),
  // Printed on the tax invoice (HSN / SAC)
  hsnCode: varchar('hsn_code', { length: 8 }),
  // BOUGHT only: what one casting / blank costs (₹). It replaces the raw material on the quote
  boughtPricePerPiece: numeric('bought_price_per_piece', { precision: 12, scale: 2 }),
  // JOB_WORK only: ₹ per piece charged instead of any material cost
  handlingCharge: numeric('handling_charge', { precision: 12, scale: 4 }),
  name: varchar('name', { length: 255 }).notNull(),
  description: text('description'),
  category: varchar('category', { length: 100 }),
  drawingNo: varchar('drawing_no', { length: 100 }),
  materialSpec: varchar('material_spec', { length: 255 }),
  weightKg: numeric('weight_kg', { precision: 10, scale: 3 }),              // finish weight per piece
  unit: varchar('unit', { length: 20 }).notNull().default('pcs'),
  customerId: uuid('customer_id').references(() => vendors.id),
  // The customer's own part number (they quote / order with it)
  customerPartNo: varchar('customer_part_no', { length: 100 }),
  // Raw stock per piece: ROUND_BAR | HEX_BAR | SQUARE_BAR | FLAT_BAR | PLATE | TUBE | CASTING | FORGING | OTHER
  stockShape: varchar('stock_shape', { length: 20 }),
  stockSizeMm: numeric('stock_size_mm', { precision: 10, scale: 3 }),     // Ø / across flats / thickness
  stockWidthMm: numeric('stock_width_mm', { precision: 10, scale: 3 }),   // flat / plate width
  stockLengthMm: numeric('stock_length_mm', { precision: 10, scale: 3 }), // cut length incl. facing / parting
  stockWeightKg: numeric('stock_weight_kg', { precision: 10, scale: 3 }), // input weight per piece (casting / cut bar)
  // Main raw material: input weight × its price is the material cost; input − finish weight is the scrap
  rawMaterialId: uuid('raw_material_id').references((): AnyPgColumn => materials.id),
  // DRAFT until released (needs an approved primary drawing + approved routing); only RELEASED items are quoted / made
  status: varchar('status', { length: 10 }).notNull().default('DRAFT'),
  releasedAt: timestamp('released_at'),
  releasedBy: uuid('released_by'),
  // Stock below this (pieces, own stock on the shelf) is flagged on the stock overview; reorderQty is what to buy / make then
  reorderLevel: numeric('reorder_level', { precision: 12, scale: 3 }),
  reorderQty: numeric('reorder_qty', { precision: 12, scale: 3 }),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

// Item documents that are not drawings (material test certificate, packing standard, customer spec, PO terms…)
export const itemDocuments = pgTable('item_documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  itemId: uuid('item_id').notNull().references(() => items.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 255 }).notNull(),
  // Optional reference: spec no, certificate no, revision…
  refNo: varchar('ref_no', { length: 100 }),
  filePath: varchar('file_path', { length: 500 }).notNull(),
  fileName: varchar('file_name', { length: 255 }),
  notes: text('notes'),
  /** The item's main photo (one image per item): shown in lists and beside the name */
  isMain: boolean('is_main').notNull().default(false),
  uploadedBy: uuid('uploaded_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const operations = pgTable('operations', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  description: text('description'),
  /** The built-in kind (decides machine / by hand / outside); a type the company added sets it from its "works like" */
  operationType: operationTypeEnum('operation_type').notNull(),
  /** A type the company added (operation_types.code), shown instead of the built-in kind's name */
  typeCode: varchar('type_code', { length: 40 }),
  isActive: boolean('is_active').notNull().default(true),
})

/** Operation types the company added (Grinding, Welding…): each works like one built-in kind */
export const operationTypes = pgTable('operation_types', {
  code: varchar('code', { length: 40 }).primaryKey(),
  name: varchar('name', { length: 60 }).notNull().unique(),
  baseType: operationTypeEnum('base_type').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

// A routing per drawing revision of the item: the ACTIVE row is the one of the current primary revision (edited in
// place); inactive rows are the routings kept for its other revisions (made active again when that revision is made
// current — modules/master/revisionRoutings.ts) and older routings job cards still point at.
export const itemRoutings = pgTable('item_routings', {
  id: uuid('id').primaryKey().defaultRandom(),
  itemId: uuid('item_id').notNull().references(() => items.id),
  isActive: boolean('is_active').notNull().default(true),
  approvedBy: uuid('approved_by'),
  approvedAt: timestamp('approved_at'),
  // Primary drawing revision this routing was built for. FK to drawing_revisions is added in the
  // migration SQL (not here) to avoid a circular import between master and engineering schemas.
  drawingRevisionId: uuid('drawing_revision_id'),
  // Set when the primary drawing gets a newer revision; cleared by "mark reviewed" or a new AI process plan
  needsReview: boolean('needs_review').notNull().default(false),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  // Last change to the steps — quote lines costed before it are stale
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, (t) => ({
  oneActivePerItem: uniqueIndex('item_routings_one_active_per_item').on(t.itemId).where(sql`${t.isActive}`),
}))

// Read-only history: the full steps (with tools / gauges) of a routing at each approval. Users never manage
// revisions — this answers "what did we approve / run back then".
export const routingSnapshots = pgTable('routing_snapshots', {
  id: uuid('id').primaryKey().defaultRandom(),
  routingId: uuid('routing_id').notNull().references(() => itemRoutings.id),
  drawingRevisionId: uuid('drawing_revision_id'),
  approvedAt: timestamp('approved_at').notNull().defaultNow(),
  approvedBy: uuid('approved_by'),
  stepCount: integer('step_count').notNull().default(0),
  steps: jsonb('steps').notNull(),
})

export const tools = pgTable('tools', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  toolType: varchar('tool_type', { length: 100 }),
  /** Size as written: 2525, 3232, Ø10, 16 mm */
  size: varchar('size', { length: 50 }),
  // Shown as "Description" on the Tools screen
  specification: varchar('specification', { length: 255 }),
  make: varchar('make', { length: 100 }),
  imageUrl: varchar('image_url', { length: 500 }),
  lifeUnit: toolLifeUnitEnum('life_unit').notNull(),
  // Tool cost per piece = costPerUnit ÷ totalLife (parts one tool makes); holders are never charged
  totalLife: numeric('total_life', { precision: 10, scale: 2 }),
  currentLifeRemaining: numeric('current_life_remaining', { precision: 10, scale: 2 }),
  costPerUnit: numeric('cost_per_unit', { precision: 12, scale: 2 }),
  // false = holder / boring bar / chuck: lasts for years, not charged per piece
  isConsumable: boolean('is_consumable').notNull().default(true),
  // Inserts the tool holds at once (face mill = 6): a routing line with an insert pays for that many (null = 1)
  insertPockets: integer('insert_pockets'),
  /** Inserts this tool takes (several): the setup offers these first once the tool is picked */
  insertIds: uuid('insert_ids').array().notNull().default(sql`'{}'::uuid[]`),
  // Tool crib: how many are on the shelf (tooling_ledger holds every movement), the reorder point, the level to order
  // up to, and the bin
  stockQty: integer('stock_qty').notNull().default(0),
  minStockQty: integer('min_stock_qty').notNull().default(0),
  maxStockQty: integer('max_stock_qty'),
  storageLocation: varchar('storage_location', { length: 100 }),
  // One code = one physical tool: on a machine now (fitted by an operator's tool change), or rejected (worn / broken
  // — it never comes back; the replacement is another code). Neither = in the store.
  onMachineId: uuid('on_machine_id').references(() => machines.id),
  rejectedAt: timestamp('rejected_at'),
  rejectedReason: varchar('rejected_reason', { length: 255 }),
  rejectedBy: uuid('rejected_by').references(() => employees.id),
  isActive: boolean('is_active').notNull().default(true),
})

export const routingOperations = pgTable('routing_operations', {
  id: uuid('id').primaryKey().defaultRandom(),
  routingId: uuid('routing_id').notNull().references(() => itemRoutings.id),
  sequence: integer('sequence').notNull(),
  operationId: uuid('operation_id').notNull().references(() => operations.id),
  machineType: text('machine_type'),
  /**
   * One exact machine the step runs on (null = any machine of machineType). machineType is then the machine's own
   * type, so quotes and type-based screens keep working; released tasks start in this machine's queue.
   */
  machineId: uuid('machine_id').references(() => machines.id),
  setupTimeMin: numeric('setup_time_min', { precision: 8, scale: 2 }),
  // Four decimals: the screen works in seconds (55 s = 0.9167 min)
  cycleTimeMin: numeric('cycle_time_min', { precision: 10, scale: 4 }),
  // Loading one piece, machine waiting: part of the time per piece (costed with the cycle)
  loadUnloadTimeMin: numeric('load_unload_time_min', { precision: 10, scale: 4 }),
  // Unloading one piece: part of the time per piece too
  unloadTimeMin: numeric('unload_time_min', { precision: 10, scale: 4 }),
  // Measuring / checking one piece (operator, machine waiting): part of the time per piece
  measureTimeMin: numeric('measure_time_min', { precision: 10, scale: 4 }),
  // Any other cost of one piece on this step (₹: packing, special gauge, coating…), added to the step's cost in quotes
  otherCostPerPiece: numeric('other_cost_per_piece', { precision: 12, scale: 2 }),
  /** What the other cost is for (packing, coating, special gauge…), shown with it */
  otherCostNote: varchar('other_cost_note', { length: 255 }),
  // Pieces between quantity checks on the tablet; shown to the operator
  qtyCheckEvery: integer('qty_check_every'),
  usualBatch: integer('usual_batch'),
  // Weight going in and out of this step: gives the step's material yield (information; quotes use the item's weights)
  inputWeightKg: numeric('input_weight_kg', { precision: 10, scale: 3 }),
  outputWeightKg: numeric('output_weight_kg', { precision: 10, scale: 3 }),
  // Tool pockets on the machine for this step (blank = 4, or more when a higher pocket is used)
  pocketCount: integer('pocket_count'),
  // Uploaded files the operator opens on the tablet
  drawingFile: varchar('drawing_file', { length: 500 }),
  setupSheetFile: varchar('setup_sheet_file', { length: 500 }),
  fixturePhotoFile: varchar('fixture_photo_file', { length: 500 }),
  /**
   * How the step is done: MACHINE = a setup on a machine (machine type, tools, NC, setting approval);
   * MANUAL = in-house hand work without a machine (tapping, deburring, inspection…);
   * OUTSIDE = a vendor does it (= isExternal, kept in step for older code)
   */
  workType: varchar('work_type', { length: 10 }).notNull().default('MACHINE'),
  isExternal: boolean('is_external').notNull().default(false),
  vendorId: uuid('vendor_id').references(() => vendors.id),
  /** Outside step: days the vendor usually takes (sets the expected return date when pieces are sent) */
  vendorDays: integer('vendor_days'),
  // Outsourced step: vendor price per piece or per kg (kg uses the item's weight)
  externalRate: numeric('external_rate', { precision: 12, scale: 2 }),
  externalRateUnit: varchar('external_rate_unit', { length: 10 }),
  notes: text('notes'),
  cuttingSpeedMmin: numeric('cutting_speed_m_min', { precision: 8, scale: 2 }),
  feedMmRev: numeric('feed_mm_rev', { precision: 8, scale: 4 }),
  depthOfCutMm: numeric('depth_of_cut_mm', { precision: 8, scale: 3 }),
  spindleRpm: integer('spindle_rpm'),
  coolantType: varchar('coolant_type', { length: 50 }),
  fixtureCode: varchar('fixture_code', { length: 100 }),
  surfaceFinishRa: numeric('surface_finish_ra', { precision: 6, scale: 3 }),
  workInstructions: text('work_instructions'),
  qualityCheckType: varchar('quality_check_type', { length: 50 }),
  inspectionFrequency: integer('inspection_frequency'),
  ncProgramRef: varchar('nc_program_ref', { length: 100 }),
  dncProgramNo: varchar('dnc_program_no', { length: 100 }),
  /**
   * Setting approval on this step: the first pieces (trial batch) must be approved before the rest can be made.
   * Off for steps without a machine setup (inspection, deburring, assembly) and for outsourced steps.
   */
  settingApprovalRequired: boolean('setting_approval_required').notNull().default(true),
  /** Pieces of the trial batch (null = the shop default, 5). Only used when setting approval is required. */
  firstOffQty: integer('first_off_qty'),
}, (t) => ({
  machineIdx: index('routing_operations_machine_idx').on(t.machineId),
}))

export const operationTools = pgTable('operation_tools', {
  id: uuid('id').primaryKey().defaultRandom(),
  routingOperationId: uuid('routing_operation_id').notNull().references(() => routingOperations.id, { onDelete: 'cascade' }),
  toolId: uuid('tool_id').notNull().references(() => tools.id),
  // The insert in this tool, if any. Its cost goes by edges: price ÷ edges ÷ pieces per edge
  insertId: uuid('insert_id').references(() => cuttingInserts.id),
  quantity: integer('quantity').notNull().default(1),
  // With an insert: pieces one edge makes on this part. Without: parts one tool makes (blank = tool master)
  expectedLifePieces: integer('expected_life_pieces'),
  toolPosition: varchar('tool_position', { length: 20 }),
  // Free text from before inserts could be picked (and from AI plans); insertId wins when both are set
  insertGrade: varchar('insert_grade', { length: 100 }),
  cuttingSpeedMmin: numeric('cutting_speed_m_min', { precision: 8, scale: 2 }),
  feedMmRev: numeric('feed_mm_rev', { precision: 8, scale: 4 }),
  // ₹ per piece typed for this tool on this step; null = worked out from the tool and insert
  costPerPiece: numeric('cost_per_piece', { precision: 10, scale: 4 }),
  // Typed on this step: the tool's ₹ per piece, the insert's ₹ per insert; null = from the tool / insert master
  toolPrice: numeric('tool_price', { precision: 12, scale: 2 }),
  insertPrice: numeric('insert_price', { precision: 12, scale: 2 }),
})

export const operationGauges = pgTable('operation_gauges', {
  id: uuid('id').primaryKey().defaultRandom(),
  routingOperationId: uuid('routing_operation_id').notNull().references(() => routingOperations.id, { onDelete: 'cascade' }),
  gaugeId: uuid('gauge_id').references(() => gauges.id),
  parameter: varchar('parameter', { length: 255 }).notNull(),
  nominalMm: numeric('nominal_mm', { precision: 10, scale: 4 }),
  tolerancePlusMm: numeric('tolerance_plus_mm', { precision: 10, scale: 4 }),
  toleranceMinusMm: numeric('tolerance_minus_mm', { precision: 10, scale: 4 }),
  unit: varchar('unit', { length: 20 }).notNull().default('mm'),
  checkFrequency: varchar('check_frequency', { length: 50 }),
  notes: text('notes'),
})

export const materials = pgTable('materials', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  materialType: materialTypeEnum('material_type').notNull(),
  unit: varchar('unit', { length: 20 }).notNull(),
  // OWN = in-house material (MI###); CUSTOMER = customer-supplied job-work material (MJ###, not built yet)
  ownerType: materialOwnerEnum('owner_type').notNull().default('OWN'),
  // Same for every piece of this material (a different weight is a different material). Piece units only.
  weightPerPieceKg: numeric('weight_per_piece_kg', { precision: 10, scale: 3 }),
  unitCost: numeric('unit_cost', { precision: 12, scale: 2 }),
  // What the scrap dealer pays per kg of this material's chips / turnings (₹/kg)
  scrapRate: numeric('scrap_rate', { precision: 12, scale: 2 }),
  // The scrap type this material turns into when machined (its price comes from the type). Replaces the per-material scrap rate.
  scrapTypeId: uuid('scrap_type_id'),
  // Bar stock (round, hex, square, flat, pipe, tube): kept as whole bars of a standard length, cut into pieces
  // (stores/barCut). Shape and size describe the section; kg per metre turns a length into a weight.
  shape: varchar('shape', { length: 20 }),
  sizeMm: numeric('size_mm', { precision: 8, scale: 2 }),
  barLengthMm: numeric('bar_length_mm', { precision: 9, scale: 1 }),
  kgPerMeter: numeric('kg_per_meter', { precision: 9, scale: 4 }),
  // The cutter is offered "keep for reuse" for a leftover at least this long, otherwise "scrap" (their choice)
  minRemnantMm: numeric('min_remnant_mm', { precision: 8, scale: 1 }),
  // Stock below this (in the material's unit) is flagged on the stock overview; reorderQty is what to buy then
  reorderLevel: numeric('reorder_level', { precision: 12, scale: 3 }),
  reorderQty: numeric('reorder_qty', { precision: 12, scale: 3 }),
  isActive: boolean('is_active').notNull().default(true),
})

export const itemBom = pgTable('item_bom', {
  id: uuid('id').primaryKey().defaultRandom(),
  itemId: uuid('item_id').notNull().references(() => items.id),
  materialId: uuid('material_id').notNull().references(() => materials.id),
  quantityPerPiece: numeric('quantity_per_piece', { precision: 12, scale: 4 }).notNull(),
  unit: varchar('unit', { length: 20 }).notNull(),
  notes: text('notes'),
})

export const gauges = pgTable('gauges', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  gaugeType: varchar('gauge_type', { length: 100 }),
  rangeMin: numeric('range_min', { precision: 12, scale: 4 }),
  rangeMax: numeric('range_max', { precision: 12, scale: 4 }),
  leastCount: numeric('least_count', { precision: 12, scale: 6 }),
  // Instruments & equipment register: maker's serial, make, range as written ("0-300", "1600 X 1000"), price paid
  serialNo: varchar('serial_no', { length: 100 }),
  /** Instrument, Gauge, or the company's own kind */
  category: varchar('category', { length: 50 }),
  make: varchar('make', { length: 100 }),
  rangeText: varchar('range_text', { length: 100 }),
  price: numeric('price', { precision: 12, scale: 2 }),
  /** Main photo (record_photos), shown in the list */
  imageUrl: varchar('image_url', { length: 500 }),
  /** Out for calibration: where it went and since when (calibrationStatus IN_CALIBRATION) */
  calibrationSentTo: varchar('calibration_sent_to', { length: 255 }),
  calibrationSentAt: timestamp('calibration_sent_at'),
  storageLocation: varchar('storage_location', { length: 255 }),
  calibrationFrequencyDays: integer('calibration_frequency_days'),
  lastCalibratedAt: timestamp('last_calibrated_at'),
  nextCalibrationDue: timestamp('next_calibration_due'),
  certificateNo: varchar('certificate_no', { length: 100 }),
  calibrationStatus: calibrationStatusEnum('calibration_status').notNull().default('VALID'),
  isActive: boolean('is_active').notNull().default(true),
})

export const rejectReasons = pgTable('reject_reasons', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  description: text('description').notNull(),
  category: varchar('category', { length: 50 }).notNull(),
  isActive: boolean('is_active').notNull().default(true),
})

// C=rhombic 80°, D=rhombic 55°, R=round, S=square, T=triangle, V=rhombic 35°, W=trigon, K=55° parallelogram
export const insertShapeEnum = pgEnum('insert_shape', ['C', 'D', 'R', 'S', 'T', 'V', 'W', 'K', 'B'])

export const cuttingInserts = pgTable('cutting_inserts', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 100 }).notNull().unique(),   // ISO code e.g. CNMG120408-MF
  name: varchar('name', { length: 255 }).notNull(),             // friendly name
  shape: insertShapeEnum('shape'),
  inscribedCircleMm: numeric('inscribed_circle_mm', { precision: 6, scale: 2 }),
  thicknessMm: numeric('thickness_mm', { precision: 6, scale: 2 }),
  cornerRadiusMm: numeric('corner_radius_mm', { precision: 6, scale: 2 }),   // "Nose radius" on the screen
  cuttingEdges: integer('cutting_edges').notNull().default(4),
  // Size as the crib writes it: "160404", "09T308", "400" (the name carries the family: TNMG, APMT, MGMN)
  size: varchar('size', { length: 50 }),
  make: varchar('make', { length: 100 }),            // e.g. Iscar, Sandvik
  imageUrl: varchar('image_url', { length: 500 }),
  grade: varchar('grade', { length: 100 }),          // e.g. P25, K20, M10
  coating: varchar('coating', { length: 100 }),       // e.g. TiAlN, CVD
  material: varchar('material', { length: 100 }),     // compatible work material
  vendorId: uuid('vendor_id').references(() => vendors.id),
  pricePerInsert: numeric('price_per_insert', { precision: 10, scale: 2 }).notNull().default('0'),
  piecesPerEdge: integer('pieces_per_edge'),          // expected life per cutting edge
  currentStock: integer('current_stock').notNull().default(0),
  minStockQty: integer('min_stock_qty').notNull().default(0),
  maxStockQty: integer('max_stock_qty'),
  storageLocation: varchar('storage_location', { length: 100 }),
  notes: text('notes'),                               // "Description" on the screen
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

// Relations
export const vendorsRelations = relations(vendors, ({ many }) => ({
  items: many(items),
}))

export const machinesRelations = relations(machines, ({ many }) => ({
  pmSchedules: many(machinePmSchedules),
  certifications: many(employeeCertifications),
  costs: many(machineCosts),
}))

export const machineCostsRelations = relations(machineCosts, ({ one }) => ({
  machine: one(machines, { fields: [machineCosts.machineId], references: [machines.id] }),
  costHead: one(costHeads, { fields: [machineCosts.costHeadId], references: [costHeads.id] }),
}))

export const employeesRelations = relations(employees, ({ one, many }) => ({
  shift: one(shifts, { fields: [employees.shiftId], references: [shifts.id] }),
  certifications: many(employeeCertifications),
}))

export const itemsRelations = relations(items, ({ one, many }) => ({
  customer: one(vendors, { fields: [items.customerId], references: [vendors.id] }),
  routings: many(itemRoutings),
  bom: many(itemBom),
}))

export const itemRoutingsRelations = relations(itemRoutings, ({ one, many }) => ({
  item: one(items, { fields: [itemRoutings.itemId], references: [items.id] }),
  operations: many(routingOperations),
}))

export const routingOperationsRelations = relations(routingOperations, ({ one, many }) => ({
  routing: one(itemRoutings, { fields: [routingOperations.routingId], references: [itemRoutings.id] }),
  operation: one(operations, { fields: [routingOperations.operationId], references: [operations.id] }),
  vendor: one(vendors, { fields: [routingOperations.vendorId], references: [vendors.id] }),
  operationTools: many(operationTools),
  operationGauges: many(operationGauges),
}))

export const operationGaugesRelations = relations(operationGauges, ({ one }) => ({
  routingOperation: one(routingOperations, { fields: [operationGauges.routingOperationId], references: [routingOperations.id] }),
  gauge: one(gauges, { fields: [operationGauges.gaugeId], references: [gauges.id] }),
}))

/** A vendor seen as a customer (same table) */
export type Customer = typeof vendors.$inferSelect
export type NewCustomer = typeof vendors.$inferInsert
export type Vendor = typeof vendors.$inferSelect
export type Employee = typeof employees.$inferSelect
export type Machine = typeof machines.$inferSelect
export type CostHead = typeof costHeads.$inferSelect
export type MachineCost = typeof machineCosts.$inferSelect
export type Item = typeof items.$inferSelect
export type Operation = typeof operations.$inferSelect
export type Material = typeof materials.$inferSelect
export type Tool = typeof tools.$inferSelect
export type Gauge = typeof gauges.$inferSelect
export type Shift = typeof shifts.$inferSelect
export type OperationGauge = typeof operationGauges.$inferSelect
export type CuttingInsert = typeof cuttingInserts.$inferSelect
export type NewCuttingInsert = typeof cuttingInserts.$inferInsert

// Photos of tools, cutting inserts and vendors (items keep theirs among their documents). One per record is the
// MAIN photo; for tools and inserts its path is also on the row (image_url), which lists and the shop floor show.
export const RECORD_PHOTO_ENTITIES = ['TOOL', 'INSERT', 'VENDOR', 'GAUGE'] as const
export const recordPhotos = pgTable('record_photos', {
  id: uuid('id').primaryKey().defaultRandom(),
  entityType: varchar('entity_type', { length: 20 }).notNull(),
  entityId: uuid('entity_id').notNull(),
  filePath: varchar('file_path', { length: 500 }).notNull(),
  fileName: varchar('file_name', { length: 255 }),
  isMain: boolean('is_main').notNull().default(false),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  recordIdx: index('record_photos_record_idx').on(t.entityType, t.entityId),
}))

/**
 * Master → Outside work: what each vendor asks for one setup of an item (₹ per piece, days to do a lot). Several
 * vendors per setup; the lot planner compares them with doing the setup in the shop.
 */
export const stepVendorRates = pgTable('step_vendor_rates', {
  id: uuid('id').primaryKey().defaultRandom(),
  routingOperationId: uuid('routing_operation_id').notNull().references(() => routingOperations.id, { onDelete: 'cascade' }),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id),
  ratePerPiece: numeric('rate_per_piece', { precision: 12, scale: 2 }).notNull(),
  /** Days the vendor takes for a lot (send → back) */
  leadDays: integer('lead_days'),
  notes: text('notes'),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, (t) => ({
  stepVendorUq: uniqueIndex('step_vendor_rates_step_vendor_uq').on(t.routingOperationId, t.vendorId),
}))
