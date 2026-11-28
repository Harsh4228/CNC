// What "Add new …" asks for, per kind of record: only the fields the server requires (and one or two that make the
// record usable at once), the call that creates it, and the permission that call needs. Add a kind here and every
// picker of that kind can create it — see docs/quick-create.md.
import { masterApi, hrApi, scrapApi } from '@/lib/api'
import { MACHINE_TYPES, COST_HEAD_CATEGORIES, COST_BASES, COST_BASIS_LABEL, enumLabel } from '@/lib/machineCost'

export type QuickEntityKey =
  | 'customer' | 'vendor' | 'item' | 'material' | 'machine' | 'operation' | 'employee'
  | 'tool' | 'insert' | 'gauge' | 'costHead' | 'scrapType' | 'shift'

export interface QuickOption { value: string; label: string }

export interface QuickField {
  name: string
  label: string
  type: 'text' | 'number' | 'select' | 'time' | 'secret' | 'customer'
  required?: boolean
  options?: QuickOption[]
  /** Options loaded when the dialog opens (e.g. roles) */
  loadOptions?: () => Promise<QuickOption[]>
  placeholder?: string
  hint?: string
  inputMode?: 'numeric' | 'decimal' | 'text'
  /** Shown only when this returns true for the values typed so far */
  showIf?: (v: Record<string, string>) => boolean
}

export interface QuickEntity {
  key: QuickEntityKey
  /** "vendor" → "Add new vendor" */
  label: string
  /** Server permission of the create route — without it, no "Add new" is offered */
  permission: string
  /** The full form, for details the quick form leaves out (opened in a new tab) */
  fullFormPath: string
  /** The field that gets what the person typed after /new */
  nameField: string
  fields: QuickField[]
  /** Starting values (besides the typed name) */
  defaults?: Record<string, string>
  /** Suggests the next code ("CUST-03") from the existing ones */
  suggestCode?: { field: string; prefix: string; list: () => Promise<{ code?: string | null }[]> }
  /** Turns the form values into the request body */
  toBody?: (v: Record<string, string>) => Record<string, unknown>
  create: (body: Record<string, unknown>) => Promise<QuickRecord>
  /** React-query keys containing one of these words are refreshed after a create */
  queryStems: string[]
  /** How the new record reads in a picker */
  display: (r: QuickRecord) => string
}

export type QuickRecord = { id: string; code?: string | null; name?: string | null; [k: string]: unknown }

const opts = (values: readonly string[], label: (v: string) => string = enumLabel) => values.map((v) => ({ value: v, label: label(v) }))
const listOf = (p: Promise<unknown>) => p.then((r) => ((r as { items?: unknown[] })?.items ?? (Array.isArray(r) ? r : [])) as { code?: string | null }[])
const nameCode = (r: QuickRecord) => (r.code ? `${r.name ?? ''} (${r.code})` : String(r.name ?? ''))

const VENDOR_TYPES = [{ value: 'MATERIAL', label: 'Material supplier' }, { value: 'SERVICE', label: 'Service provider (job work)' }, { value: 'BOTH', label: 'Material & service' }]
const MATERIAL_TYPES = [{ value: 'RAW_MATERIAL', label: 'Raw material' }, { value: 'CONSUMABLE', label: 'Consumable' }, { value: 'SPARE_PART', label: 'Spare part' }]
const UNITS = ['KG', 'GM', 'LTR', 'ML', 'MTR', 'MM', 'NOS', 'PCS', 'SET', 'BOX', 'ROLL', 'SHEET']
const OPERATION_TYPES = ['MACHINING', 'INSPECTION', 'QUALITY_CHECK', 'EXTERNAL', 'DEBURRING', 'ASSEMBLY']
const TOOL_TYPES = ['Holder', 'Endmill', 'Drill', 'Tap', 'Reamer', 'Boring bar', 'Insert', 'Other']

export const QUICK_ENTITIES: Record<QuickEntityKey, QuickEntity> = {
  customer: {
    key: 'customer', label: 'customer', permission: 'vendors.edit', fullFormPath: '/master/vendors/new', nameField: 'name',
    fields: [
      { name: 'name', label: 'Customer name', type: 'text', required: true },
      { name: 'code', label: 'Code', type: 'text', required: true, hint: 'Short code used on documents' },
      { name: 'contactPerson', label: 'Contact person', type: 'text' },
      { name: 'phone', label: 'Phone', type: 'text', inputMode: 'numeric' },
    ],
    suggestCode: { field: 'code', prefix: 'CUST-', list: () => listOf(masterApi.getCustomers({ pageSize: 500 })) },
    // Customers and vendors are one list: the new firm shows in both pickers
    create: (b) => masterApi.createCustomer(b), queryStems: ['customer', 'vendor'], display: nameCode,
  },
  vendor: {
    key: 'vendor', label: 'vendor', permission: 'vendors.edit', fullFormPath: '/master/vendors/new', nameField: 'name',
    fields: [
      { name: 'name', label: 'Vendor name', type: 'text', required: true },
      { name: 'code', label: 'Code', type: 'text', required: true },
      { name: 'vendorType', label: 'Vendor type', type: 'select', required: true, options: VENDOR_TYPES },
      { name: 'phone', label: 'Phone', type: 'text', inputMode: 'numeric' },
    ],
    defaults: { vendorType: 'MATERIAL' },
    suggestCode: { field: 'code', prefix: 'VEND-', list: () => listOf(masterApi.getVendors({ pageSize: 500 })) },
    toBody: (v) => ({ ...v, rating: null }),
    create: (b) => masterApi.createVendor(b), queryStems: ['vendor', 'customer'], display: nameCode,
  },
  item: {
    key: 'item', label: 'item', permission: 'items.edit', fullFormPath: '/master/items/new', nameField: 'name',
    fields: [
      { name: 'name', label: 'Item name', type: 'text', required: true },
      { name: 'itemType', label: 'Item type', type: 'select', required: true,
        options: [{ value: 'IN_HOUSE', label: 'In-house (our material)' }, { value: 'JOB_WORK', label: 'Job work (customer supplies material)' }] },
      { name: 'customerId', label: 'Customer', type: 'customer', required: true, showIf: (v) => v.itemType === 'JOB_WORK',
        hint: 'A job-work item belongs to the customer who supplies its material' },
      { name: 'customerPartNo', label: 'Customer part no.', type: 'text' },
      { name: 'unit', label: 'Unit', type: 'select', options: opts(UNITS, (u) => u) },
    ],
    defaults: { itemType: 'IN_HOUSE', unit: 'PCS' },
    toBody: (v) => ({ ...v, customerId: v.itemType === 'JOB_WORK' ? v.customerId : undefined }),
    create: (b) => masterApi.createItem(b), queryStems: ['item'], display: nameCode,
  },
  material: {
    key: 'material', label: 'material', permission: 'materials.edit', fullFormPath: '/master/materials/new', nameField: 'name',
    fields: [
      { name: 'name', label: 'Material name', type: 'text', required: true, placeholder: 'e.g. EN8 bar Ø50' },
      { name: 'materialType', label: 'Type', type: 'select', required: true, options: MATERIAL_TYPES },
      { name: 'unit', label: 'Unit', type: 'select', required: true, options: opts(UNITS, (u) => u) },
      { name: 'unitCost', label: 'Price per unit (₹)', type: 'number', inputMode: 'decimal' },
    ],
    defaults: { materialType: 'RAW_MATERIAL', unit: 'KG' },
    create: (b) => masterApi.createMaterial(b), queryStems: ['material'], display: nameCode,
  },
  machine: {
    key: 'machine', label: 'machine', permission: 'machines.edit', fullFormPath: '/master/machines/new', nameField: 'name',
    fields: [
      { name: 'name', label: 'Machine name', type: 'text', required: true, placeholder: 'e.g. CNC Turning Centre 3' },
      { name: 'code', label: 'Machine code', type: 'text', required: true, placeholder: 'e.g. CNC-03' },
      { name: 'machineType', label: 'Machine type', type: 'select', required: true, options: opts(MACHINE_TYPES) },
    ],
    defaults: { machineType: 'TURNING_CENTER' },
    create: (b) => masterApi.createMachine(b), queryStems: ['machine'], display: nameCode,
  },
  operation: {
    key: 'operation', label: 'operation', permission: 'operations.edit', fullFormPath: '/master/operations/new', nameField: 'name',
    fields: [
      { name: 'name', label: 'Operation name', type: 'text', required: true, placeholder: 'e.g. CNC Turning – 1st Side' },
      { name: 'code', label: 'Code', type: 'text', required: true, placeholder: 'e.g. OP-CNC-T1' },
      { name: 'operationType', label: 'Type', type: 'select', required: true, options: opts(OPERATION_TYPES) },
    ],
    defaults: { operationType: 'MACHINING' },
    create: (b) => masterApi.createOperation(b), queryStems: ['operation'], display: nameCode,
  },
  employee: {
    key: 'employee', label: 'employee', permission: 'hr.employees', fullFormPath: '/hr/employees/new', nameField: 'name',
    fields: [
      { name: 'name', label: 'Full name', type: 'text', required: true },
      { name: 'phone', label: 'Mobile no.', type: 'text', required: true, inputMode: 'numeric', placeholder: '98765 43210' },
      { name: 'role', label: 'Role', type: 'select', required: true, hint: 'Admin / HR logins are added from HR → Employees',
        loadOptions: async () => ((await hrApi.getRoles()) as { role: string; label?: string; privileged?: boolean }[])
          .filter((r) => !r.privileged && r.role !== 'ADMIN').map((r) => ({ value: r.role, label: r.label ?? enumLabel(r.role) })) },
      { name: 'tabletPin', label: 'Tablet PIN', type: 'secret', required: true, inputMode: 'numeric', hint: '4 to 6 digits — operators sign in on the tablet with it',
        showIf: (v) => v.role === 'OPERATOR' },
      { name: 'password', label: 'First password', type: 'secret', required: true, hint: 'They change it at first sign-in',
        showIf: (v) => !!v.role && v.role !== 'OPERATOR' },
    ],
    toBody: (v) => (v.role === 'OPERATOR' ? { ...v, password: undefined } : { ...v, tabletPin: undefined }),
    create: (b) => hrApi.createEmployee(b), queryStems: ['employee'], display: nameCode,
  },
  tool: {
    key: 'tool', label: 'tool', permission: 'tools.edit', fullFormPath: '/master/tools/new', nameField: 'name',
    fields: [
      { name: 'name', label: 'Tool name', type: 'text', required: true, placeholder: 'e.g. Drill Ø8.5 carbide' },
      { name: 'code', label: 'Code', type: 'text', required: true },
      { name: 'toolType', label: 'Type', type: 'select', required: true, options: opts(TOOL_TYPES, (t) => t) },
      { name: 'make', label: 'Make', type: 'text', required: true, placeholder: 'e.g. Sandvik' },
      { name: 'specification', label: 'Specification', type: 'text', required: true, placeholder: 'e.g. Ø8.5 × 70 mm' },
      { name: 'costPerUnit', label: 'Cost per tool (₹)', type: 'number', required: true, inputMode: 'decimal' },
      { name: 'totalLife', label: 'Life (pieces per tool)', type: 'number', required: true, inputMode: 'numeric' },
    ],
    defaults: { toolType: 'Drill' },
    create: (b) => masterApi.createTool(b), queryStems: ['tool'], display: nameCode,
  },
  insert: {
    key: 'insert', label: 'cutting insert', permission: 'tools.edit', fullFormPath: '/master/cutting-inserts/new', nameField: 'name',
    fields: [
      { name: 'name', label: 'Insert name', type: 'text', required: true, placeholder: 'e.g. CNMG 120408 roughing' },
      { name: 'code', label: 'Code', type: 'text', required: true, placeholder: 'e.g. CNMG120408-PM' },
      { name: 'make', label: 'Make', type: 'text', required: true, placeholder: 'e.g. Sandvik' },
      { name: 'grade', label: 'Grade', type: 'text', required: true, placeholder: 'e.g. GC4325' },
      { name: 'cuttingEdges', label: 'Cutting edges', type: 'number', required: true, inputMode: 'numeric' },
      { name: 'cornerRadiusMm', label: 'Corner radius (mm)', type: 'number', required: true, inputMode: 'decimal' },
      { name: 'pricePerInsert', label: 'Price per insert (₹)', type: 'number', required: true, inputMode: 'decimal' },
      { name: 'notes', label: 'Use', type: 'text', required: true, placeholder: 'e.g. CI roughing, OD' },
    ],
    create: (b) => masterApi.createCuttingInsert(b), queryStems: ['insert'], display: nameCode,
  },
  gauge: {
    key: 'gauge', label: 'gauge', permission: 'gauges.edit', fullFormPath: '/master/gauges/new', nameField: 'name',
    fields: [
      { name: 'name', label: 'Gauge name', type: 'text', required: true, placeholder: 'e.g. Outside micrometer 150-175' },
      { name: 'code', label: 'Code', type: 'text', required: true },
    ],
    create: (b) => masterApi.createGauge(b), queryStems: ['gauge'], display: nameCode,
  },
  costHead: {
    key: 'costHead', label: 'cost head', permission: 'costing.edit', fullFormPath: '/master/cost-heads/new', nameField: 'name',
    fields: [
      { name: 'name', label: 'Name', type: 'text', required: true, placeholder: 'e.g. Electricity' },
      { name: 'code', label: 'Code', type: 'text', required: true, placeholder: 'e.g. ELEC' },
      { name: 'category', label: 'Category', type: 'select', required: true, options: opts(COST_HEAD_CATEGORIES) },
      { name: 'basis', label: 'Basis', type: 'select', required: true, options: opts(COST_BASES, (b) => COST_BASIS_LABEL[b as keyof typeof COST_BASIS_LABEL]) },
      { name: 'defaultAmount', label: 'Default amount (₹)', type: 'number', required: true, inputMode: 'decimal' },
    ],
    defaults: { category: 'OTHER', basis: 'PER_MONTH' },
    create: (b) => masterApi.createCostHead(b), queryStems: ['cost-head', 'costhead', 'cost_head'], display: nameCode,
  },
  scrapType: {
    key: 'scrapType', label: 'scrap type', permission: 'scrap.manage', fullFormPath: '/scrap/types', nameField: 'name',
    fields: [
      { name: 'name', label: 'Scrap type', type: 'text', required: true, placeholder: 'e.g. CI turnings' },
      { name: 'ratePerKg', label: 'Rate per kg (₹)', type: 'number', inputMode: 'decimal' },
    ],
    create: (b) => scrapApi.createType(b), queryStems: ['scrap'], display: (r) => String(r.name ?? ''),
  },
  shift: {
    key: 'shift', label: 'shift', permission: 'shifts.edit', fullFormPath: '/master/shifts', nameField: 'name',
    fields: [
      { name: 'name', label: 'Shift name', type: 'text', required: true, placeholder: 'e.g. Night' },
      { name: 'startTime', label: 'Starts', type: 'time', required: true },
      { name: 'endTime', label: 'Ends', type: 'time', required: true, hint: 'An end before the start means the next morning' },
    ],
    create: (b) => masterApi.createShift(b), queryStems: ['shift'], display: (r) => String(r.name ?? ''),
  },
}

/** "CUST-07" after CUST-01 … CUST-06 (keeps the zero padding the codes already use). */
export function nextCode(prefix: string, codes: (string | null | undefined)[]): string {
  let max = 0
  let width = 2
  const re = new RegExp(`^${prefix.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}(\\d+)$`, 'i')
  for (const c of codes) {
    const m = c ? re.exec(c.trim()) : null
    if (!m) continue
    max = Math.max(max, Number(m[1]))
    width = Math.max(width, m[1].length)
  }
  return `${prefix}${String(max + 1).padStart(width, '0')}`
}
