// Types: Master data: customers, vendors, items, machines, materials, tools, routings.
import type { UserRole } from './auth'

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
  prefix?: string | null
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
  city?: string
  state?: string
  pincode?: string
  gstNumber?: string
  prefix?: string | null
  vendorType: string
  rating?: number
  leadTimeDays?: number
  paymentTerms?: string
  /** Days they have to pay our invoices (customers and vendors are one record) */
  creditTermsDays: number
  notes?: string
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
  /** Number on the attendance machine */
  biometricId?: string | null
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

/** A code from the company's machine types (Master → Machines → Machine types), e.g. VMC or TURN_MILL */
export type MachineType = string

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
  /** Share of the shop's fixed costs per hour (0 unless shop cost is applied to machine rates) */
  shopOverhead?: number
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
  machines: { id: string; code: string; name: string; rate: number; setupRate?: number | null; breakdown?: MachineRateBreakdown }[]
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
  setupHourlyRate?: string | null
  /** Carries a share of Finance → Shop costs in its hour rate (false for compressors, welding sets…) */
  carriesShopCost?: boolean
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
  /** Current revision of the primary drawing */
  drawingRev?: string | null
  /** The item's first photo (an image among its documents) — the list's picture column */
  photoPath?: string | null
  /** How many photos the item has */
  photoCount?: number
  /** Has a 3D model, a routing with steps and a released NC program */
  readyToMake?: boolean
  /** IN_HOUSE (GJ-1001…) or JOB_WORK (GJ-101…, customer-supplied material). Fixed at creation. */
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
  /** ₹ per tool / per insert on this step; blank = the master price */
  toolPrice?: string | number | null
  insertPrice?: string | number | null
  /** CAM tool library: cutting minutes this tool lasts and has already cut (read only, from the server) */
  camLifeMin?: number | null
  camUsedMin?: string | number | null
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
  /** One exact machine (null = any machine of machineType) */
  machineId?: string | null
  machine?: { code: string | null; name: string | null; isActive: boolean | null } | null
  setupTimeMin?: number | string
  cycleTimeMin?: number | string
  /** Loading + unloading one piece: costed with the cycle */
  /** Loading one piece (min) */
  loadUnloadTimeMin?: number | string | null
  /** Unloading one piece (min) */
  unloadTimeMin?: number | string | null
  /** What the other cost per piece is for */
  otherCostNote?: string | null
  measureTimeMin?: number | string | null
  otherCostPerPiece?: number | string | null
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
  /** Inserts this tool takes */
  insertIds?: string[]
  /** Size as written: 2525, 3232, Ø10 */
  size?: string | null
  /** One code = one tool: on a machine now / rejected at a tool change */
  onMachineId?: string | null
  rejectedAt?: string | null
  rejectedReason?: string | null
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
  /** Inserts the tool holds at once (null = 1) */
  insertPockets?: number | null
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
  serialNo?: string | null
  /** Instrument, Gauge, or the company's own kind */
  category?: string | null
  make?: string | null
  rangeText?: string | null
  price?: number | string | null
  imageUrl?: string | null
  /** Out for calibration: where and since when */
  calibrationSentTo?: string | null
  calibrationSentAt?: string | null
  /** Who has it now (open issue); null = in the store */
  heldBy?: string | null
  heldSince?: string | null
  openIssueId?: string | null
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

/** What one machine's hour rate is made of (Machines → Machine Rates → per machine) */
export interface MachineRateBreakdown {
  running: number; depreciation: number; shopOverhead: number; computed: number
  /** The machine's own fixed hourly rate (wins over the computed one); null = computed is used */
  fixedRate: number | null
  productiveHoursPerMonth: number; utilizationPercent: number
  costs: { name: string; code: string; basis: string; amount: number; perHour: number }[]
}
