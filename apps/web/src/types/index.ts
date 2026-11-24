// ─── Auth & Users ────────────────────────────────────────────────────────────

/** Roles that ship with the app */
export type SystemRole =
  | 'ADMIN'
  | 'MANAGER'
  | 'OPERATOR'
  | 'QUALITY'
  | 'STORE_KEEPER'
  | 'FINANCE'
  | 'HR'
  | 'SAFETY'
  | 'CUSTOMER'

/** A built-in role or a custom one created in Admin → Roles & Permissions */
export type UserRole = SystemRole | (string & {})

export interface User {
  id: string
  /** Employee ID used to log in (e.g. OPI323232); null for email-only accounts (customer portal, older users) */
  username?: string | null
  email: string | null
  role: UserRole
  employeeId?: string
  /** Logged in with an initial password — must set their own before using the app */
  mustChangePassword?: boolean
  name?: string | null
  /** Optional photo (upload path), set in Admin → Users */
  photoUrl?: string | null
  /** User list only: the linked employee's code and the latest sign-in */
  employeeCode?: string | null
  lastLoginAt?: string | null
  /** Operators: whether a tablet PIN is set */
  hasTabletPin?: boolean
  isActive: boolean
  createdAt: string
  /** What this user's role may do (keys like 'sales.edit') — ADMIN gets every key */
  permissions?: string[]
  /** When two-step sign-in was switched on (null = off) */
  mfaEnabledAt?: string | null
  /** The company signed in to (sent with login / refresh / me) */
  company?: CompanyInfo
}

/** The signed-in company: its modules, plan limits and period (Super admin sets them) */
export interface CompanyInfo {
  code: string
  name: string
  plan: string
  modules: string[]
  maxUsers: number | null
  maxMachines: number | null
  /** Trial / paid period end (ISO); null = open-ended */
  accessEndsAt: string | null
  /** The period has ended: everything can be seen, nothing changed */
  readOnly: boolean
  /** Features switched off inside the company's modules (e.g. "sales.orders") */
  disabledFeatures?: string[]
  /** Web paths of those features: hidden from the menu, refused when opened */
  hiddenPaths?: string[]
}

/** Admin → Roles & Permissions */
export interface PermissionGroup {
  module: string
  label: string
  permissions: { key: string; label: string }[]
}

export interface RoleInfo {
  code: string
  name: string
  idPrefix: string
  description: string | null
  isSystem: boolean
  /** Customer portal role (not staff) */
  external: boolean
  /** ADMIN: every permission, cannot be edited */
  allPermissions: boolean
  /** Can manage users / employees / roles — only an Admin may assign or edit it */
  privileged: boolean
  permissions: string[]
  userCount: number
  updatedAt: string
}

/** A signed-in browser / device of the current user (Profile → Signed-in devices) */
export interface UserSession {
  id: string
  sharedDevice: boolean
  userAgent: string | null
  ip: string | null
  createdAt: string
  lastSeenAt: string
  expiresAt: string
  /** This browser */
  current: boolean
}

// ─── API ─────────────────────────────────────────────────────────────────────

export interface ApiResponse<T> {
  success: boolean
  data: T
  message?: string
}

export interface PaginatedResponse<T> {
  items: T[]
  total: number
  page: number
  limit: number
  totalPages: number
}

export interface PaginationParams {
  page?: number
  limit?: number
  search?: string
  sort?: string
  order?: 'asc' | 'desc'
}

// ─── Master Data ─────────────────────────────────────────────────────────────

export interface Customer {
  id: string
  code: string
  name: string
  contactPerson: string
  phone: string
  email?: string
  address?: string
  city?: string
  state?: string
  gstNumber?: string
  creditTermsDays: number
  notes?: string
  isActive: boolean
  createdAt: string
  updatedAt: string
}

export interface Vendor {
  id: string
  code: string
  name: string
  contactPerson?: string
  phone?: string
  email?: string
  address?: string
  gstNumber?: string
  vendorType: string
  rating?: number
  leadTimeDays?: number
  paymentTerms?: string
  isActive: boolean
  createdAt: string
}

export interface Employee {
  id: string
  /** Employee ID — also the login username for employees added in HR (e.g. OPI323232) */
  code: string
  name: string
  department: string
  designation: string
  shiftId?: string
  shift?: Shift
  phone: string
  email?: string
  dateOfJoining: string
  isActive: boolean
  aadharNo?: string | null
  bankAccount?: string | null
  ifsc?: string | null
  /** HR endpoints only: the employee's login (never the password) */
  login?: EmployeeLogin | null
  certifications?: Certification[]
  createdAt: string
}

export interface EmployeeLogin {
  userId: string
  username: string | null
  role: UserRole
  isActive: boolean
  /** Still on the initial password from HR (never for operators: they use a PIN) */
  mustChangePassword: boolean
  /** Operators: whether a tablet PIN is set */
  hasTabletPin?: boolean
}

/** GET /hr/roles — roles offered when adding an employee, with the employee ID prefix */
export interface RoleOption {
  /** Can manage users / employees / roles — only an Admin may give it or edit such accounts */
  privileged?: boolean
  role: UserRole
  label: string
  prefix: string
}

export interface Certification {
  id: string
  employeeId: string
  machineId?: string
  operationId?: string
  machine?: Machine
  operation?: Operation
  certifiedOn: string
  validUntil?: string
  isActive: boolean
}

export type MachineStatus = 'RUNNING' | 'IDLE' | 'BREAKDOWN' | 'MAINTENANCE' | 'OFFLINE'

export type MachineType =
  | 'VMC' | 'HMC' | 'VTL' | 'LATHE' | 'TURNING_CENTER' | 'TURN_MILL' | 'MILLING' | 'BORING'
  | 'DRILLING' | 'TAPPING' | 'GRINDING' | 'EDM' | 'WIRE_CUT' | 'SAWING' | 'WELDING' | 'INSPECTION' | 'OTHER'

export type MachineControlType = 'CNC' | 'CONVENTIONAL' | 'SEMI_AUTOMATIC' | 'MANUAL'

export type CostHeadCategory = 'ENERGY' | 'MAINTENANCE' | 'LUBRICATION' | 'CONSUMABLE' | 'LABOUR' | 'OVERHEAD' | 'INSURANCE' | 'OTHER'

export type CostBasis = 'PER_HOUR' | 'PER_KWH' | 'PER_MONTH' | 'PER_YEAR'

export interface CostHead {
  id: string
  code: string
  name: string
  category: CostHeadCategory
  basis: CostBasis
  defaultAmount: string
  description?: string | null
  isActive: boolean
  createdAt: string
}

export interface MachineCost {
  id: string
  costHeadId: string
  amount: string
  notes?: string | null
  costHeadCode: string
  costHeadName: string
  category: CostHeadCategory
  basis: CostBasis
  /** ₹ per machine hour, computed by the API */
  perHour: number
}

/** Machine hour rate breakdown computed by the API (₹ / hour) */
export interface MachineRate {
  running: number
  depreciation: number
  total: number
  hoursPerMonth: number
  /** Productive share of available hours used for the rate */
  utilizationPercent: number
  productiveHoursPerMonth: number
}

/** GET /master/machine-type-rates — the rate quotes use per machine type */
export interface MachineTypeRate {
  machineType: MachineType
  rate: number | null
  source: 'FIXED' | 'AVERAGE' | 'NONE'
  averageRate: number | null
  fixedRate: number | null
  /** Rate for setup time; null = the same as the run rate */
  setupRate: number | null
  machineCount: number
  unratedCount: number
  machines: { id: string; code: string; name: string; rate: number }[]
}

/** GET /sales/costing-settings — shop defaults for quoting */
export interface CostingSettings {
  defaultUtilizationPercent: number
  quoteValidityDays: number
  defaultScrapPercent: number
  defaultOverheadPercent: number
  defaultMarginPercent: number
  scrapHistoryMinPieces: number
  /** ₹/hr for hand work (inspection, deburring) and steps without a machine rate */
  labourRatePerHour: number
  /** Packing & forwarding % added to every new quote line */
  packingPercent: number
  /** Freight ₹ per kg of finished weight (0 = ex-works) */
  freightPerKg: number
}

/** Default terms printed on new quotations (GET/PUT /sales/quote-terms) */
export interface QuoteTerms {
  paymentTerms: string
  deliveryTerms: string
  freightTerms: string
  otherTerms: string
}

/** POST /master/machines/calculate-rate */
export interface MachineRatePreview {
  rate: MachineRate
  costs: { costHeadId: string; amount: string; perHour: number }[]
}

// Numeric columns arrive from the API as strings (Postgres numeric).
// Cost fields, `costs` and `rate` are omitted for roles without cost access.
export interface Machine {
  id: string
  code: string
  name: string
  machineType: MachineType
  controlType: MachineControlType
  controllerMake?: string | null
  manufacturer?: string
  model?: string
  serialNo?: string
  yearOfManufacture?: number
  location?: string
  currentStatus: MachineStatus
  shiftCapacityHours?: string | null
  shiftsPerDay?: number | null
  workingDaysPerMonth?: number | null
  purchaseDate?: string
  installationDate?: string | null
  warrantyExpiry?: string
  amcExpiry?: string
  depreciationRate?: string | null
  energyRatingKw?: string | null
  numberOfAxes?: number | null
  spindleMaxRpm?: number | null
  spindlePowerKw?: string | null
  toolMagazineCapacity?: number | null
  xTravelMm?: string | null
  yTravelMm?: string | null
  zTravelMm?: string | null
  tableSize?: string | null
  maxJobWeightKg?: string | null
  maxTurningDiaMm?: string | null
  purchaseCost?: string
  installationCost?: string
  usefulLifeYears?: number | null
  salvageValue?: string
  avgLoadPercent?: string | null
  utilizationPercent?: string | null
  hourlyRate?: string | null
  notes?: string | null
  costs?: MachineCost[]
  rate?: MachineRate
  isActive: boolean
  createdAt: string
}

export type OperationType = 'MACHINING' | 'INSPECTION' | 'QUALITY_CHECK' | 'EXTERNAL' | 'DEBURRING' | 'ASSEMBLY'

export type ItemType = 'IN_HOUSE' | 'JOB_WORK'

export interface Item {
  id: string
  code: string
  /** IN_HOUSE (GI####) or JOB_WORK (GJ####, customer-supplied material). Fixed at creation. */
  itemType?: ItemType
  /** JOB_WORK only: ₹ per piece charged instead of material */
  handlingCharge?: string | null
  /** How the part starts: cut from bar, bought ready to machine, or the customer's */
  startFrom?: 'BAR' | 'BOUGHT' | 'CUSTOMER' | null
  hsnCode?: string | null
  /** A bought part: what one costs (only roles with costing.view) */
  boughtPricePerPiece?: string | null
  name: string
  description?: string
  category?: string
  drawingNo?: string
  materialSpec?: string
  weightKg?: number
  unit: string
  customerId?: string
  customer?: Customer
  /** The customer's own part number */
  customerPartNo?: string | null
  /** Raw stock per piece */
  stockShape?: StockShape | null
  stockSizeMm?: string | null
  stockWidthMm?: string | null
  stockLengthMm?: string | null
  stockWeightKg?: string | null
  /** DRAFT until released (approved primary drawing + routing); only RELEASED items are quoted / produced */
  status?: ItemStatus
  releasedAt?: string | null
  isActive: boolean
  createdAt: string
  /** Detail only (GET /master/items/:id) */
  bom?: ItemBomLine[]
  drawings?: ItemDrawing[]
  /** Detail only: what still stops a DRAFT item from being released */
  releaseBlockers?: string[]
}

export type ItemStatus = 'DRAFT' | 'RELEASED'
export type StockShape = 'ROUND_BAR' | 'HEX_BAR' | 'SQUARE_BAR' | 'FLAT_BAR' | 'PLATE' | 'TUBE' | 'CASTING' | 'FORGING' | 'OTHER'

/** GET /engineering/items/:id/drawing-conflicts — primary drawing's reading vs the item */
export interface DrawingConflict {
  field: 'materialSpec' | 'weightKg' | 'description' | 'name' | 'customerPartNo'
  label: string
  itemValue: string | null
  drawingValue: string
  /** MISSING = item has no value yet; DIFFERENT = both set and they disagree */
  kind: 'MISSING' | 'DIFFERENT'
}

/** BOM line; unitCost / lineCost are omitted for roles without cost access. */
export interface ItemBomLine {
  id?: string
  materialId: string
  quantityPerPiece: string
  unit: string
  notes?: string | null
  unitCost?: string | null
  lineCost?: number
  material?: { code: string; name: string } | null
}

/** A library drawing linked to an item, with its current revision file. */
export type DrawingType = 'PART' | 'ASSEMBLY' | 'PROCESS' | 'INSPECTION' | 'CASTING' | 'MODEL_3D'

/** A drawing of an item, with its current revision file. */
export interface ItemDrawing {
  id: string
  drawingNo: string
  title?: string | null
  drawingType?: DrawingType
  isPrimary?: boolean
  currentRevision?: string | null
  filePath?: string | null
  approvedAt?: string | null
}

/**
 * A drawing belongs to one item (item null = uploaded, not yet assigned). One of an item's drawings is
 * primary; the customer is the item's customer.
 */
export interface Drawing {
  id: string
  itemId: string | null
  item: { id: string; code: string; name: string; customerName: string | null } | null
  drawingNo: string
  title?: string | null
  drawingType: DrawingType
  isPrimary: boolean
  currentRevision?: string | null
  createdAt: string
  currentRevisionData?: {
    id: string
    filePath: string | null
    changeNotes: string | null
    approvedBy: string | null
    approvedAt: string | null
    createdAt: string
  } | null
}

export interface Operation {
  id: string
  code: string
  name: string
  operationType: OperationType
  description?: string
  isActive: boolean
}

export interface OperationTool {
  id?: string
  routingOperationId?: string
  toolId?: string
  tool?: { code: string; name: string; type?: string; spec?: string }
  /** The insert in this tool; its cost goes by edges */
  insertId?: string | null
  insert?: { code: string; name: string; grade?: string | null; make?: string | null; edges: number } | null
  quantity?: number
  /** With an insert: pieces one edge makes on this part. Without: parts one tool makes (blank = tool master) */
  expectedLifePieces?: number
  toolPosition?: string
  insertGrade?: string
  cuttingSpeedMmin?: string | number
  feedMmRev?: string | number
  /** ₹ per piece typed for this tool; blank = worked out from the tool and insert */
  costPerPiece?: string | number | null
}

export type RoutingFileKind = 'drawing' | 'setup-sheet' | 'fixture-photo'

export interface OperationGauge {
  id?: string
  routingOperationId?: string
  gaugeId?: string
  gauge?: { code: string; name: string }
  parameter: string
  nominalMm?: string | number
  tolerancePlusMm?: string | number
  toleranceMinusMm?: string | number
  unit?: string
  checkFrequency?: string
  notes?: string
}

/** How a routing step is done */
export type WorkType = 'MACHINE' | 'MANUAL' | 'OUTSIDE'

export interface RoutingOperation {
  id: string
  routingId: string
  sequence: number
  operationId: string
  operation?: Operation
  machineType?: MachineType
  setupTimeMin?: number | string
  cycleTimeMin?: number | string
  /** Loading + unloading one piece: costed with the cycle */
  loadUnloadTimeMin?: number | string | null
  /** Pieces between quantity checks on the tablet */
  qtyCheckEvery?: number | string | null
  usualBatch?: number | string | null
  inputWeightKg?: number | string | null
  outputWeightKg?: number | string | null
  /** Tool pockets on the machine for this step */
  pocketCount?: number | string | null
  drawingFile?: string | null
  setupSheetFile?: string | null
  fixturePhotoFile?: string | null
  /** How the step is done: MACHINE (setup on a machine) | MANUAL (in-house, no machine) | OUTSIDE (vendor) */
  workType?: WorkType
  /** Outside step: days the vendor usually takes */
  vendorDays?: number | string | null
  isExternal: boolean
  vendorId?: string
  /** Outsourced step: vendor price per piece or per kg of item weight */
  externalRate?: string | number | null
  externalRateUnit?: 'PIECE' | 'KG' | null
  notes?: string
  cuttingSpeedMmin?: string | number
  feedMmRev?: string | number
  depthOfCutMm?: string | number
  spindleRpm?: number
  coolantType?: string
  fixtureCode?: string
  surfaceFinishRa?: string | number
  workInstructions?: string
  qualityCheckType?: string
  inspectionFrequency?: number
  /** Setting approval on this step: the first pieces (trial batch) must be approved before the rest can be made */
  settingApprovalRequired?: boolean
  /** Pieces in the trial batch (blank = shop default, 5) */
  firstOffQty?: number | null
  ncProgramRef?: string
  /** DNC machine program number (MACHINE steps only) */
  dncProgramNo?: string | null
  tools?: OperationTool[]
  gauges?: OperationGauge[]
}

export interface Routing {
  id: string
  itemId: string
  item?: Item
  /** One routing per item (no revisions); old inactive rows exist only for job-card history */
  status: 'DRAFT' | 'APPROVED' | 'OBSOLETE'
  operationCount?: number
  operations?: RoutingOperation[]
  approvedBy?: string
  approvedAt?: string
  isActive: boolean
  createdAt: string
  /** Last change to the steps */
  updatedAt?: string
  /** The primary drawing got a newer revision than the one this routing was built for */
  needsReview?: boolean
  builtFor?: { drawingNo: string; revision: string | null; approvedAt: string | null } | null
  latestDrawing?: { drawingNo: string; revision: string; approvedAt: string | null } | null
}

export interface Material {
  id: string
  code: string
  name: string
  materialType: 'RAW_MATERIAL' | 'CONSUMABLE' | 'SPARE_PART'
  unit: string
  ownerType?: 'OWN' | 'CUSTOMER'
  weightPerPieceKg?: string | null
  unitCost: string | null
  isActive: boolean
  currentStock?: string
  lotCount?: number
}

export interface Tool {
  id: string
  code: string
  name: string
  toolType?: string
  specification?: string
  lifeUnit: 'HOURS' | 'PIECES'
  totalLife: number
  currentLifeRemaining: number
  costPerUnit?: number
  make?: string | null
  imageUrl?: string | null
  /** false = holder / boring bar: never charged per piece */
  isConsumable?: boolean
  isActive: boolean
  lifeLowAlert?: boolean
}

export interface Gauge {
  id: string
  code: string
  name: string
  gaugeType?: string
  rangeMin?: number
  rangeMax?: number
  leastCount?: number
  storageLocation?: string
  calibrationFrequencyDays?: number
  lastCalibratedAt?: string
  nextCalibrationDue?: string
  certificateNo?: string
  calibrationStatus: 'VALID' | 'OVERDUE' | 'IN_CALIBRATION'
  isActive: boolean
}

export interface Shift {
  id: string
  name: string
  startTime: string
  endTime: string
  isActive: boolean
}

// ─── Sales ───────────────────────────────────────────────────────────────────

export type RFQStatus = 'OPEN' | 'QUOTED' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED'

export interface RFQ {
  id: string
  rfqNo: string
  customerId: string
  customer?: { id: string; name: string; code: string }
  receivedDate: string
  requiredBy?: string
  status: RFQStatus
  items?: RFQItem[]
  notes?: string
  createdAt: string
}

export interface RFQItem {
  id: string
  rfqId: string
  itemId: string
  item?: { name: string; code: string; drawingNo?: string }
  qty: string | number
  /** Pieces per setup for quoting (null = qty) */
  lotSize?: number | null
  drawingNo?: string
  notes?: string
}

export type QuotationStatus = 'DRAFT' | 'SENT' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED' | 'SUPERSEDED'
export type LostReason = 'PRICE' | 'DELIVERY' | 'TECHNICAL' | 'NO_RESPONSE' | 'OTHER'

export interface QuotationRevision {
  id: string
  quotNo: string
  revisionNo: number
  status: QuotationStatus
  validUntil?: string | null
  totalAmount?: string | null
  createdAt: string
}

export interface Quotation {
  id: string
  quotNo: string
  rfqId?: string
  customerId: string
  customer?: { id: string; name: string; code: string }
  validUntil?: string
  /** Effective status (DRAFT / SENT past validity reads EXPIRED) */
  status: QuotationStatus
  storedStatus?: QuotationStatus
  revisionNo?: number
  rootQuotationId?: string | null
  totalAmount?: string | number
  discountPct?: string | number
  taxPct?: string | number
  notes?: string
  paymentTerms?: string | null
  deliveryTerms?: string | null
  freightTerms?: string | null
  otherTerms?: string | null
  lostReason?: LostReason | null
  lostNote?: string | null
  competitorPrice?: string | null
  items?: QuotationItem[]
  /** Detail only */
  revisions?: QuotationRevision[]
  isLatestRevision?: boolean
  /** Why it can't be sent / accepted right now */
  blockers?: string[]
  summary?: {
    subtotal: number; discountPct: number; discountAmount: number; taxableAmount: number
    taxPct: number; taxAmount: number; grandTotal: number
  }
  createdAt: string
}

/** Per-operation cost build-up frozen on a quotation line (see API sales.types.ts) */
export interface OperationCostLine {
  routingOperationId: string
  sequence: number
  operationCode: string | null
  operationName: string | null
  machineType: string | null
  rate: number | null
  /** LABOUR = hand work at the shop labour rate */
  rateSource: 'FIXED' | 'AVERAGE' | 'LABOUR' | 'NONE' | null
  setupRate?: number | null
  setupMin: number
  cycleMin: number
  loadUnloadMin?: number
  setupCost: number
  cycleCost: number
  toolingCost: number
  tools: { toolId: string; code: string | null; name: string | null; quantity: number; costPerUnit: number | null; lifePieces: number | null; costPerPiece: number; cuttingEdges?: number; costPerEdge?: number | null; insert?: { code: string | null; price: number | null; edges: number; piecesPerEdge: number | null; costPerEdge: number | null }; source?: 'LIFE' | 'INSERT' | 'EDGES' | 'DIRECT' | 'HOLDER' | 'MISSING' }[]
  isExternal: boolean
  vendorName: string | null
  externalRate: number | null
  externalRateUnit: 'PIECE' | 'KG' | null
  outsourcingCost: number
  actual: { cycleMin: number | null; setupMin: number | null; jobs: number; pieces: number } | null
}

export interface CostBreakdown {
  qty: number
  lotSize: number
  weightKg: number | null
  material: { materialId: string; code: string | null; name: string | null; qtyPerPiece: number; unit: string; unitCost: number | null; cost: number; fromItemWeight?: boolean }[]
  /** Job-work item: customer-supplied material, priced on this handling charge instead */
  jobWork?: { handlingCharge: number | null } | null
  /** Machining scrap per piece (input − finish weight) and what it sells for — info only, never in the price */
  metalScrap?: { inputKg: number; finishKg: number; scrapKg: number; scrapPct: number; scrapRate: number | null; scrapValue: number | null; materialId?: string; materialName?: string | null } | null
  operations: OperationCostLine[]
  scrap: { pct: number; source: 'HISTORY' | 'DEFAULT'; pieces: number }
  /** Shop overhead on the in-house machine time (absent on older lines) */
  overhead?: { perMachineHour: number; minutesPerPiece: number; cost: number } | null
  routing: { id: string; status: 'APPROVED' | 'DRAFT' } | null
  warnings: string[]
  /** Missing inputs that leave the price too low (subset of warnings) */
  gaps?: string[]
}

/** Price build-up of one piece (POST /sales/quotations/calculate, GET /master/items/:id/cost) */
export interface PriceLine {
  qty: number
  materialCost: number; machineCost: number; toolingCost: number; outsourcingCost: number; handlingCost: number; otherCost: number
  scrapPct: number; overheadPct: number; marginPct: number; packingPct: number
  freightCost: number; nreCost: number
  baseCost: number; scrapAmount: number; overheadAmount: number; nrePerPiece: number
  exWorksPrice: number; packingAmount: number; marginAmount: number
  calculatedUnitPrice: number; unitPrice: number; totalPrice: number; isOverride: boolean
  overheadCost?: number | null
}

/** GET /master/items/:id/cost */
export interface PieceCost {
  breakdown: CostBreakdown
  isEstimate: boolean
  drawingNo: string | null
  drawingRevision: string | null
  price: PriceLine
}

/** GET /sales/quotations/:id/document — what the customer receives */
export interface QuotationDocument {
  quotation: { quotNo: string; status: QuotationStatus; revisionNo: number; date: string; validUntil: string | null; rfqNo: string | null; notes: string | null }
  company: { name: string; gstNumber: string | null; address: string | null; phone: string | null; email: string | null; logoUrl: string | null }
  customer: { name: string; code: string; address: string | null; state: string | null; gstNumber: string | null; contactPerson: string | null; phone: string | null; email: string | null }
  lines: { sr: number; itemCode: string; description: string; customerPartNo: string | null; drawingNo: string | null; drawingRevision: string | null; qty: number; unitPrice: number; totalPrice: number }[]
  summary: { subtotal: number; discountPct: number; discountAmount: number; taxableAmount: number; taxPct: number; taxAmount: number; grandTotal: number }
  terms: { payment: string | null; delivery: string | null; freight: string | null; other: string | null }
}


/** GET /sales/quotations/estimate — routing cost of one piece (see API quoteCosting.ts) */
export interface ItemCostEstimate {
  materialCost: number
  machineCost: number
  toolingCost: number
  outsourcingCost: number
  /** Job-work items: handling charge per piece (their material is the customer's) */
  handlingCost: number
  scrapPct: number
  /** Overhead ₹/pc from Shop costs × machine time; null = no shop costs entered */
  overheadCost: number | null
  lotSize: number
  routingId: string | null
  isEstimate: boolean
  drawingRevisionId: string | null
  drawingNo: string | null
  drawingRevision: string | null
  breakdown?: CostBreakdown
}
export interface QuotationLineCheck {
  needsReview: boolean
  isEstimate: boolean
  drawingChanged: boolean
  routingChanged: boolean
  currentDrawingRevision: string | null
  warnings: string[]
}

export interface QuotationItem {
  id: string
  quotationId: string
  itemId: string
  item?: { name: string; code: string }
  qty: string | number
  lotSize?: number | null
  materialCost?: string | number
  machineCost?: string | number
  toolingCost?: string | number
  outsourcingCost?: string | number
  handlingCost?: string | number
  otherCost?: string | number
  scrapPct?: string | number
  nreCost?: string | number
  overheadPct?: string | number
  /** Overhead ₹/pc from Shop costs; null = overheadPct of the cost */
  overheadCost?: string | number | null
  marginPct?: string | number
  packingPct?: string | number
  freightCost?: string | number
  unitPrice?: string | number
  totalPrice?: string | number
  routingId?: string | null
  drawingRevisionId?: string | null
  drawingNo?: string | null
  drawingRevision?: string | null
  isEstimate?: boolean
  costBreakdown?: CostBreakdown | null
  costedAt?: string | null
  check?: QuotationLineCheck
}

export type SOStatus = 'OPEN' | 'IN_PROGRESS' | 'DISPATCHED' | 'INVOICED' | 'CLOSED' | 'CANCELLED'

export interface SalesOrder {
  id: string
  soNo: string
  customerId: string
  customer?: { id: string; name: string; gstNumber?: string }
  quotationId?: string
  customerPoNo?: string
  soDate: string
  deliveryDate?: string
  status: SOStatus
  items?: SOItem[]
  totalAmount?: string | number
  notes?: string
  createdAt: string
}

export interface SOItem {
  id: string
  soId: string
  itemId: string
  item?: { name: string; code: string; drawingNumber?: string }
  qty: string | number
  qtyDispatched?: string | number
  unitPrice: string | number
  drawingRev?: string
  deliveryDate?: string
}

export interface Complaint {
  id: string
  complaintNo: string
  customerId: string
  customer?: Customer
  soId?: string
  type: string
  description: string
  severity: string
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED'
  complaintDate: string
  closedDate?: string
  rootCause?: string
  correctiveAction?: string
  createdAt: string
}

// ─── Production ──────────────────────────────────────────────────────────────

export type Priority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
export type WorkOrderStatus =
  | 'PLANNED'
  | 'RELEASED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'ON_HOLD'

export interface WorkOrder {
  id: string
  woNo: string
  soId?: string
  salesOrder?: SalesOrder
  itemId: string
  item?: Item
  customer?: Customer
  routingId?: string
  qty: number | string
  qtyCompleted: number | string
  qtyRejected: number | string
  startDate?: string
  dueDate?: string
  priority: Priority
  status: WorkOrderStatus
  notes?: string
  jobCards?: JobCard[]
  createdAt: string
  /** Sales Order line the work order was made for */
  soItemId?: string | null
  /** 'legacy' = released before tasks existed: job-card screens (types/production.ts) */
  mode?: 'tasks' | 'legacy'
}

export type JobCardStatus =
  | 'PENDING'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'PAUSED'
  | 'COMPLETED'
  | 'ON_HOLD'

export interface JobCard {
  id: string
  jcNo: string
  woId: string
  workOrder?: WorkOrder
  routingOperationId?: string
  operationId: string
  operation?: Operation
  sequence: number
  machineId?: string
  machine?: Machine
  operatorId?: string
  operator?: Employee
  plannedQty: number | string
  goodQty: number | string
  rejectQty: number | string
  startedAt?: string
  completedAt?: string
  status: JobCardStatus
  timeLogs?: TimeLog[]
  pieceLogs?: PieceLog[]
  notes?: string
  createdAt: string
}

export interface TimeLog {
  id: string
  jobCardId: string
  event: 'START' | 'PAUSE' | 'RESUME' | 'COMPLETE'
  timestamp: string
  reason?: string
  description?: string
  createdBy?: string
}

export interface PieceLog {
  id: string
  jobCardId: string
  goodQty: number
  rejectQty: number
  rejectReasons?: string[]
  notes?: string
  loggedAt: string
  operatorId: string
  operator?: Employee
}

// ─── Procurement ─────────────────────────────────────────────────────────────

export interface PurchaseOrder {
  id: string
  poNo: string
  vendorId: string
  vendor?: Vendor
  type: 'MATERIAL' | 'SERVICE' | 'CAPITAL'
  poDate: string
  expectedDelivery?: string
  amount?: number
  taxAmount?: number
  totalAmount?: number
  status: 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'SENT' | 'PARTIAL' | 'RECEIVED' | 'CLOSED' | 'CANCELLED'
  items?: POItem[]
  notes?: string
  approvedBy?: string
  approvedAt?: string
  createdAt: string
}

export interface POItem {
  id: string
  poId: string
  materialId?: string
  material?: Material
  description: string
  quantity: number | string
  receivedQty?: number | string
  unit: string
  unitPrice: number | string
  taxRate?: number | string
  lineTotal?: number | string
}

export interface GRN {
  id: string
  grnNo: string
  poId: string
  purchaseOrder?: PurchaseOrder
  vendor?: Vendor
  receivedDate: string
  receivedBy?: string
  items?: GRNItem[]
  status: 'DRAFT' | 'SUBMITTED' | 'QC_PENDING' | 'ACCEPTED' | 'REJECTED'
  notes?: string
  createdAt: string
}

export interface GRNItem {
  id: string
  grnId: string
  poItemId?: string
  poItem?: POItem
  receivedQty: number | string
  acceptedQty?: number | string
  rejectedQty?: number | string
  lotNumber?: string
  expiryDate?: string
  storageLocation?: string
  rejectionReason?: string
}

// ─── Stores ──────────────────────────────────────────────────────────────────

export interface StockItem {
  id: string
  materialId: string
  material?: Material
  currentStock: number | string
  reservedStock?: number | string
  availableStock?: number | string
  unit: string
  status: 'OK' | 'OUT' | 'EXCESS'
  lastUpdated?: string
}

export interface MaterialLot {
  id: string
  lotNo: string
  materialId: string
  grId: string | null
  qtyReceived: string
  qtyAvailable: string
  unit: string
  supplierLotNo: string | null
  expiryDate: string | null
  storageLocation: string | null
  status: 'AVAILABLE' | 'DEPLETED' | 'QUARANTINE' | 'REJECTED'
  createdAt: string
  material?: Material | null
  grnNo?: string | null
}

export interface MaterialIssuance {
  id: string
  issueNumber: string
  jobCardId?: string
  jobCard?: JobCard
  woId?: string
  workOrder?: WorkOrder
  materialId: string
  material?: Material
  lotId?: string
  lot?: MaterialLot
  quantity: number | string
  unit: string
  issuedTo?: string
  issuedBy?: string
  issuedAt: string
  purpose?: string
}

// ─── Quality ─────────────────────────────────────────────────────────────────

export interface Inspection {
  id: string
  inspectionNo: string
  jobCardId?: string
  jobCard?: JobCard
  type: 'FIRST_PIECE' | 'PATROL' | 'FINAL' | 'INCOMING' | 'OUTGOING'
  inspectorId?: string
  inspector?: Employee
  inspectionDate: string
  parameters?: InspectionParameter[]
  status: 'PENDING' | 'IN_PROGRESS' | 'PASSED' | 'FAILED' | 'CONDITIONALLY_PASSED'
  notes?: string
  createdAt: string
}

export interface InspectionParameter {
  id?: string
  name: string
  nominal: number | string
  tolerancePlus: number | string
  toleranceMinus: number | string
  unit?: string
  gaugeId?: string
  actual?: number | string
  result?: 'OK' | 'NG'
  notes?: string
}

export interface NCR {
  id: string
  ncrNo: string
  jobCardId?: string
  jobCard?: JobCard
  inspectionId?: string
  itemId?: string
  item?: Item
  qty: number | string
  rejectReason: string
  defectType?: string
  disposition?: 'USE_AS_IS' | 'REWORK' | 'REPAIR' | 'SCRAP' | 'RETURN_TO_VENDOR'
  dispositionNotes?: string
  capaId?: string
  capa?: CAPA
  status: 'OPEN' | 'DISPOSITIONED' | 'REWORK_IN_PROGRESS' | 'CLOSED'
  raisedBy?: string
  closedBy?: string
  createdAt: string
  closedAt?: string
}

export interface CAPA {
  id: string
  capaNo: string
  ncrId?: string
  complaintId?: string
  rootCause: string
  rootCauseMethod?: string
  responsibleId?: string
  responsible?: Employee
  dueDate: string
  status: 'OPEN' | 'IN_PROGRESS' | 'EFFECTIVENESS_REVIEW' | 'CLOSED'
  actions?: CAPAAction[]
  effectivenessReview?: string
  closedAt?: string
  createdAt: string
}

export interface CAPAAction {
  id?: string
  action: string
  responsible?: string
  dueDate?: string
  completed?: boolean
  completedAt?: string
}

// ─── Tool Room ───────────────────────────────────────────────────────────────

export interface ToolIssue {
  id: string
  toolId: string
  tool?: Tool
  jobCardId?: string
  jobCard?: JobCard
  operatorId?: string
  operator?: Employee
  issuedAt: string
  returnedAt?: string
  conditionAtReturn?: string
  lifeConsumed?: number
  status: 'ISSUED' | 'RETURNED' | 'LOST'
}

export interface GaugeCalibrationLog {
  id: string
  gaugeId: string
  gauge?: Gauge
  calibratedBy?: string
  calibrationDate: string
  validUntil: string
  certificateNumber?: string
  result: 'PASS' | 'FAIL' | 'ADJUSTED'
  agency?: string
  notes?: string
  createdAt: string
}

export interface FixtureAsset {
  id: string
  code: string
  name: string
  assetType: 'DIE' | 'MOLD' | 'FIXTURE' | 'JIG' | 'TEMPLATE'
  ownership: 'INTERNAL' | 'CUSTOMER'
  customerId?: string
  currentLocation?: string
  status: 'AVAILABLE' | 'IN_USE' | 'MAINTENANCE' | 'RETIRED'
  lastUsedAt?: string
  nextMaintenanceDue?: string
  notes?: string
}

// ─── Maintenance ─────────────────────────────────────────────────────────────

export interface MaintenanceTicket {
  id: string
  ticketNo: string
  machineId: string
  machine?: Machine
  ticketType: 'BREAKDOWN' | 'PREVENTIVE' | 'PREDICTIVE' | 'MODIFICATION'
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
  status: 'OPEN' | 'IN_PROGRESS' | 'ON_HOLD' | 'RESOLVED' | 'CLOSED'
  description: string
  reportedBy?: string
  reportedAt?: string
  assignedTo?: string
  resolution?: string
  workLogs?: MaintenanceWorkLog[]
  createdAt: string
}

export interface MaintenanceWorkLog {
  id: string
  ticketId: string
  technicianId?: string
  technician?: Employee
  startTime: string
  endTime?: string
  workDone?: string
  notes?: string
}

export interface PMSchedule {
  id: string
  machineId: string
  machine?: Machine
  machineName?: string
  pmType: string
  /** DAYS (calendar) or RUNNING_HOURS (hours the machine ran) */
  basis?: 'DAYS' | 'RUNNING_HOURS'
  frequencyDays: number
  frequencyHours?: number | null
  lastDoneAt?: string
  nextDueAt?: string
  isActive: boolean
  isOverdue?: boolean
  daysUntilDue?: number | null
  /** Running-hours schedules: hours since the last PM and where they come from */
  hours?: { hoursRun: number; hoursLeft: number; everyHours: number; percentUsed: number; isOverdue: boolean; isDueSoon: boolean; source: 'MACHINE' | 'TABLET' } | null
}

export interface SparePart {
  id: string
  partNo?: string
  name: string
  machineId?: string
  unit: string
  quantity: number
  minQuantity: number
  storageLocation?: string
  unitCost?: number
  supplier?: string
  isActive?: boolean
}

// ─── Dispatch ────────────────────────────────────────────────────────────────

export interface FinishedGood {
  id: string
  woId: string
  jobCardId?: string
  itemId: string
  lotNo?: string
  qty: number | string
  inspectionId?: string
  storageLocation?: string
  status: 'AVAILABLE' | 'ON_HOLD' | 'DISPATCHED' | 'SCRAPPED'
  receivedAt: string
}

export interface DispatchNote {
  id: string
  dnNo: string
  customerId?: string
  customer?: Customer
  soId: string
  salesOrder?: SalesOrder
  dispatchDate: string
  vehicleNo?: string
  driverName?: string
  driverContact?: string
  transporter?: string
  courierName?: string
  trackingNumber?: string
  lrNumber?: string
  deliveryAddress?: string
  remarks?: string
  status: 'PENDING' | 'DISPATCHED' | 'DELIVERED' | 'RETURNED'
  items?: DispatchItem[]
  createdAt: string
}

export interface DispatchItem {
  id: string
  dnId: string
  itemId: string
  item?: Item
  woId?: string
  fgId?: string
  lotNumber?: string
  quantity: number | string
  unit?: string
}

export interface Invoice {
  id: string
  invNo: string
  customerId: string
  customer?: Customer
  soId?: string
  salesOrder?: SalesOrder
  dnId?: string
  dispatchNote?: DispatchNote
  invoiceDate: string
  dueDate: string
  subtotal?: number | string
  taxRate?: number | string
  taxAmount?: number | string
  discount?: number | string
  totalAmount: number | string
  paidAmount?: number | string
  balanceDue?: number | string
  status: 'DRAFT' | 'SENT' | 'PARTIALLY_PAID' | 'PAID' | 'OVERDUE' | 'CANCELLED'
  notes?: string
  createdAt: string
}

export interface Payment {
  id: string
  invoiceId: string
  invoice?: Invoice
  amount: number | string
  paymentDate: string
  paymentMode: 'BANK_TRANSFER' | 'CHEQUE' | 'UPI' | 'CASH' | 'DD'
  reference?: string
  bankName?: string
  createdAt: string
}

// ─── Finance ─────────────────────────────────────────────────────────────────

export interface ARInvoice extends Invoice {
  daysOverdue?: number
  agingBucket?: '0-30' | '31-60' | '61-90' | '90+'
}

// ─── HR ──────────────────────────────────────────────────────────────────────

export interface TrainingRecord {
  id: string
  employeeId: string
  employee?: Employee
  trainingName: string
  type: 'SAFETY' | 'TECHNICAL' | 'QUALITY' | 'SOFT_SKILLS' | 'COMPLIANCE' | 'INDUCTION'
  trainer?: string
  trainingDate: string
  validTill?: string
  score?: number
  status: 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'EXPIRED'
  remarks?: string
  createdAt?: string
}

export interface EmployeeProductivity {
  employeeId: string
  employeeCode?: string
  employeeName?: string
  department?: string
  employee?: Employee
  goodQty?: number
  rejectQty?: number
  actualTimeMin?: number
  efficiencyPct?: number
  jobCount?: number
  period?: string
}

export interface Incentive {
  id: string
  employeeId: string
  employeeName?: string | null
  employeeCode?: string | null
  periodFrom: string
  periodTo: string
  // Amounts are pay data: omitted by the API for roles outside ADMIN / HR
  baseAmount?: number | string
  efficiencyBonus?: number | string
  qualityBonus?: number | string
  totalAmount?: number | string
  status: 'DRAFT' | 'APPROVED' | 'PAID'
  approvedBy?: string
  createdAt: string
}

// ─── Safety ──────────────────────────────────────────────────────────────────

export interface SafetyIncident {
  id: string
  incidentNo: string
  incidentType: string
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
  description: string
  occurredAt: string
  reportedBy?: string
  correctiveAction?: string
  machineId?: string
  machine?: Machine
  employeeId?: string
  employee?: Employee
  status: 'OPEN' | 'INVESTIGATING' | 'CLOSED'
  closedAt?: string
  createdAt: string
}

export interface SafetyDocument {
  id: string
  docType: string
  docNo?: string
  title: string
  validFrom?: string
  validUntil?: string
  isActive: boolean
  filePath?: string
  issuedBy?: string
  notes?: string
  createdAt: string
}

// ─── Dashboard & Reports ─────────────────────────────────────────────────────

export interface OEEData {
  date: string
  machineId?: string
  machineName?: string
  plannedHours: number
  runningHours: number
  availability: number
  performance: number
  quality: number
  oee: number
}

export interface Notification {
  id: string
  title: string
  message: string
  type: 'INFO' | 'WARNING' | 'ERROR' | 'SUCCESS'
  module?: string
  entityId?: string
  entityType?: string
  isRead: boolean
  createdAt: string
  link?: string
}

// ─── SaaS / Multi-tenant ─────────────────────────────────────────────────────

export interface Tenant {
  id: string
  name: string
  slug: string
  logoUrl?: string
  plan: 'STARTER' | 'PROFESSIONAL' | 'ENTERPRISE'
  isActive: boolean
  settings?: TenantSettings
}

export interface TenantSettings {
  currency: string
  dateFormat: string
  timezone: string
  logoUrl?: string
  primaryColor?: string
  modulesEnabled: string[]
}

export interface AuditLog {
  id: string
  userId: string
  action: string
  entityType: string
  entityId: string
  oldValuesJson?: Record<string, unknown>
  newValuesJson?: Record<string, unknown>
  ipAddress?: string
  createdAt: string
}

// ─── Piece traceability & operator time (API: shopfloor/pieceTracking.service.ts, quality/pieceInspection.service.ts) ──

/** What the operator is doing: setup per lot; loading / cycle / unloading / inspection / deburring per piece; losses */
export type ActivityType =
  | 'SETUP' | 'FIRST_PIECE' | 'LOADING' | 'CYCLE' | 'UNLOADING' | 'INSPECTION' | 'DEBURRING' | 'TOOL_CHANGE' | 'WAITING' | 'OTHER'

export interface ProductionLot {
  id: string
  lotNo: string
  qty: number
  status: 'OPEN' | 'IN_PROCESS' | 'COMPLETED' | 'ON_HOLD'
  notes: string | null
  createdAt: string
  materialLotId: string | null
  materialLotNo: string | null
  /** pieces per status, e.g. { IN_PROCESS: 40, OK: 8, REJECTED: 2 } */
  pieceCounts: Record<string, number>
}

/** A piece's state at one operation */
export type PieceState = 'AVAILABLE' | 'IN_PROCESS' | 'OK' | 'REJECTED' | 'REWORK' | 'WAITING_PREVIOUS' | 'REJECTED_EARLIER'

export interface JobPiece {
  id: string
  lotId: string
  pieceNo: number
  serialNo: string
  status: string
  inspectionResult: 'OK' | 'NG' | null
  state: PieceState
  startedAt: string | null
  completedAt: string | null
  rejectReason: string | null
}

export interface RunningActivity {
  id: string
  activity: ActivityType
  pieceId: string | null
  lotId: string | null
  startedAt: string
  serialNo: string | null
  pieceNo: number | null
}

export interface JobPieces {
  jobCardId: string
  previousOperation: { id: string; jcNo: string; operationName: string | null; sequence: number } | null
  lots: ProductionLot[]
  pieces: JobPiece[]
  current: RunningActivity | null
}

export interface JobTimeSummary {
  jobCardId: string
  byActivity: Record<string, { minutes: number; count: number }>
  piecesDone: number
  ok: number
  rejected: number
  actual: {
    setupMin: number
    runMinPerPiece: number | null
    cycleMinPerPiece: number | null
    handlingMinPerPiece: number | null
    lossMin: number
    totalMin: number
  }
  planned: { setupMin: number; cycleMin: number; machineType: string | null } | null
}

export interface JobTimeline {
  logs: {
    id: string; activity: ActivityType; startedAt: string; endedAt: string | null; seconds: number; running: boolean
    endReason: string | null; notes: string | null; pieceNo: number | null; serialNo: string | null; operatorName: string | null
  }[]
  summary: JobTimeSummary
}

export interface TimeAnalysis {
  workOrder: { woNo: string; qty: string; itemCode: string | null; itemName: string | null } | null
  operations: (Partial<JobTimeSummary> & {
    id: string; jcNo: string; sequence: number; status: string; isExternal: boolean; operationName: string | null
    machineName: string | null; external?: boolean
    ratePerHour?: number; actualCost?: number; actualCostPerPiece?: number | null; plannedCostPerPiece?: number | null
  })[]
}

export interface LotOption {
  id: string; lotNo: string; qty: number; status: string; woId: string; woNo: string; itemCode: string | null; itemName: string | null
}

export interface MeasurementUploadResult {
  values: number
  pieces: number
  ng: number
  matchedColumns: number
  unmatchedColumns: string[]
  unknownRows: string[]
}

export interface PieceSearchHit {
  id: string; serialNo: string; status: string; inspectionResult: 'OK' | 'NG' | null; itemCode: string | null
}

export interface PieceHistory {
  piece: {
    id: string; serialNo: string; pieceNo: number; status: string; inspectionResult: 'OK' | 'NG' | null; rejectReason: string | null
    createdAt: string; lotId: string; lotNo: string; lotQty: number; lotStatus: string; woId: string; woNo: string
    itemCode: string | null; itemName: string | null; drawingNo: string | null; materialLotNo: string | null; supplierLotNo: string | null
  }
  operations: {
    jobCardId: string; jcNo: string; sequence: number; isExternal: boolean; operationName: string | null
    status: string | null; startedAt: string | null; completedAt: string | null; rejectReason: string | null
    operatorName: string | null; machineName: string | null
    minutesByActivity: Record<string, number>
    timeline: { activity: ActivityType; startedAt: string; endedAt: string | null; durationSec: string | null }[]
  }[]
  measurements: {
    id: string; balloonNo: string | null; characteristic: string; nominal: string | null
    lowerLimit: number | null; upperLimit: number | null; measured: number | null; measuredText: string | null
    result: 'OK' | 'NG' | 'MARGINAL' | null; unit: string | null; instrument: string | null; source: string; measuredAt: string
  }[]
}

// ─── Shop costs (Finance → Shop costs) ───────────────────────────────────────
export type ShopCostFrequency = 'DAILY' | 'MONTHLY' | 'YEARLY'
export interface ShopCost {
  id: string
  name: string
  category: string
  amount: string
  frequency: ShopCostFrequency
  notes: string | null
  isActive: boolean
  updatedAt: string
}
/** What running the shop costs per month / day / hour / minute, and per productive machine hour */
export interface ShopOverhead {
  workingDaysPerMonth: number
  hoursPerDay: number
  monthly: number
  yearly: number
  perDay: number
  perHour: number
  perMinute: number
  machineHoursPerMonth: number
  machineCount: number
  perMachineHour: number | null
  perMachineMinute: number | null
  byCategory: { category: string; monthly: number; count: number }[]
}

/** What the AI read from a casting / forging drawing (POST /engineering/drawings/read-casting) */
export interface CastingReading {
  kind: 'CASTING' | 'FORGING' | 'OTHER'
  drawingNo: string | null
  revision: string | null
  title: string | null
  patternNo: string | null
  material: string | null
  materialStandard: string | null
  castingWeightKg: number | null
  /** true = printed on the drawing; false = estimated from the geometry */
  weightPrinted: boolean
  overallLengthMm: number | null
  overallWidthMm: number | null
  overallHeightMm: number | null
  machiningAllowanceMm: number | null
  heatTreatment: string | null
  tests: { test: string; detail: string }[]
  notes: string[]
}

// ─── Cutting Inserts ─────────────────────────────────────────────────────────

export type InsertShape = 'C' | 'D' | 'R' | 'S' | 'T' | 'V' | 'W' | 'K' | 'B'

export interface CuttingInsert {
  id: string
  code: string
  name: string
  shape?: InsertShape | null
  inscribedCircleMm?: string | null
  thicknessMm?: string | null
  cornerRadiusMm?: string | null
  cuttingEdges: number
  grade?: string | null
  make?: string | null
  imageUrl?: string | null
  coating?: string | null
  material?: string | null
  vendorId?: string | null
  vendorName?: string | null
  pricePerInsert: string
  piecesPerEdge?: number | null
  currentStock: number
  minStockQty: number
  notes?: string | null
  isActive: boolean
  createdAt: string
  updatedAt: string
}
