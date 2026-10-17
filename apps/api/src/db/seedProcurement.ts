/**
 * Procurement sample data: 10 materials (kg, pcs and litre), 3 purchase orders and 3 goods receipts with their
 * stock lots and ledger entries — written the way the app itself books them, so every screen shows consistent numbers.
 *
 * Needs migrations 0017 + 0018 applied first (weight_per_piece_kg, MI### codes).
 * Run with: bun run db:seed:procurement      (safe to re-run: it stops if these materials already exist)
 */
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { eq, inArray, sql } from 'drizzle-orm'
import { withSsl } from '../config/dbSsl'
import * as schema from './schema'
import { DEFAULT_SEQUENCES } from '../utils/sequenceDefaults'

const DATABASE_URL = process.env.DATABASE_URL
if (!DATABASE_URL) {
  console.error('ERROR: DATABASE_URL environment variable is not set.')
  process.exit(1)
}

const client = postgres(DATABASE_URL, withSsl({ max: 3, connection: { TimeZone: 'UTC' } }))
const rootDb = drizzle(client, { schema })
type Tx = Parameters<Parameters<typeof rootDb.transaction>[0]>[0]

const log = (m: string) => console.log(m)
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000)
const daysAhead = (n: number) => new Date(Date.now() + n * 86_400_000)
const round2 = (n: number) => Math.round(n * 100) / 100

// ── Document numbers: same rules as utils/numberSequence.ts (PO-26-00001) and master/materialCode.ts (MI005) ─────
const nextDocNo = async (tx: Tx, entityType: string) => {
  const year = new Date().getFullYear().toString().slice(-2)
  const d = DEFAULT_SEQUENCES[entityType] ?? { prefix: entityType.slice(0, 3), padLength: 5 }
  const [row] = await tx.insert(schema.numberSequences)
    .values({ entityType, prefix: d.prefix, lastNumber: 1, padLength: d.padLength })
    .onConflictDoUpdate({ target: schema.numberSequences.entityType, set: { lastNumber: sql`${schema.numberSequences.lastNumber} + 1` } })
    .returning({ prefix: schema.numberSequences.prefix, lastNumber: schema.numberSequences.lastNumber, padLength: schema.numberSequences.padLength })
  return `${row.prefix}-${year}-${String(row.lastNumber).padStart(row.padLength, '0')}`
}

const nextMaterialCode = async (tx: Tx) => {
  const [row] = await tx.insert(schema.numberSequences)
    .values({ entityType: 'MATERIAL_MI', prefix: 'MI', lastNumber: 1, padLength: 3 })
    .onConflictDoUpdate({ target: schema.numberSequences.entityType, set: { lastNumber: sql`${schema.numberSequences.lastNumber} + 1` } })
    .returning({ lastNumber: schema.numberSequences.lastNumber })
  return `MI${String(row.lastNumber).padStart(3, '0')}`
}

// ── Vendors (found by code, created only if missing) ─────────────────────────────────────────────────────────────
const VENDORS = [
  {
    code: 'VND011', name: 'Shree Ganesh Steel Traders', contactPerson: 'Mahesh Patel', phone: '9824011122',
    email: 'sales@shreeganeshsteel.in', address: 'Plot 45, Shapar Industrial Area, Rajkot, Gujarat 360024',
    gstNumber: '24AAKFS4521M1ZP', vendorType: 'MATERIAL' as const, rating: 4, leadTimeDays: 5, paymentTerms: '30 days',
  },
  {
    code: 'VND012', name: 'Gujarat Brass & Aluminium Suppliers', contactPerson: 'Imran Shaikh', phone: '9879033345',
    email: 'orders@gbasuppliers.in', address: '12, Metoda GIDC, Rajkot, Gujarat 360021',
    gstNumber: '24AACCG7810K1Z3', vendorType: 'MATERIAL' as const, rating: 4, leadTimeDays: 7, paymentTerms: '45 days',
  },
  {
    code: 'VND013', name: 'Tool Point Industrial Supplies', contactPerson: 'Kiran Desai', phone: '9898077766',
    email: 'kiran@toolpoint.co.in', address: '8, Aji Industrial Estate, Rajkot, Gujarat 360003',
    gstNumber: '24AAHFT2294P1ZK', vendorType: 'MATERIAL' as const, rating: 5, leadTimeDays: 3, paymentTerms: '15 days',
  },
]

// ── Materials. Cut-piece weights: π × (d/2)² × length × density (steel 7.85, brass 8.5 g/cm³) ───────────────────
type MaterialDef = {
  key: string; name: string; materialType: 'RAW_MATERIAL' | 'CONSUMABLE'; unit: 'KG' | 'PCS' | 'LTR'
  weightPerPieceKg?: string; unitCost: string
}
const MATERIALS: MaterialDef[] = [
  { key: 'EN8_50',     name: 'EN8 Round Bar 50 mm dia',                      materialType: 'RAW_MATERIAL', unit: 'KG',  unitCost: '78.00' },
  { key: 'EN24_40',    name: 'EN24 Round Bar 40 mm dia',                     materialType: 'RAW_MATERIAL', unit: 'KG',  unitCost: '96.00' },
  { key: 'SS304_32',   name: 'SS 304 Round Bar 32 mm dia',                   materialType: 'RAW_MATERIAL', unit: 'KG',  unitCost: '235.00' },
  { key: 'MS_PL12',    name: 'Mild Steel Plate 12 mm thick',                 materialType: 'RAW_MATERIAL', unit: 'KG',  unitCost: '62.00' },
  { key: 'AL6061_60',  name: 'Aluminium 6061 Round Bar 60 mm dia',           materialType: 'RAW_MATERIAL', unit: 'KG',  unitCost: '310.00' },
  { key: 'EN8_50_CUT', name: 'EN8 Round Bar 50 mm dia, 1000 mm cut piece',   materialType: 'RAW_MATERIAL', unit: 'PCS', unitCost: '1210.00', weightPerPieceKg: '15.413' },
  { key: 'EN19_60_CUT', name: 'EN19 Round Bar 60 mm dia, 500 mm cut piece',  materialType: 'RAW_MATERIAL', unit: 'PCS', unitCost: '1050.00', weightPerPieceKg: '11.098' },
  { key: 'BRASS_30_CUT', name: 'Brass Round Bar 30 mm dia, 300 mm cut piece', materialType: 'RAW_MATERIAL', unit: 'PCS', unitCost: '540.00', weightPerPieceKg: '1.803' },
  { key: 'CNMG',       name: 'Carbide Turning Insert CNMG 120408',           materialType: 'CONSUMABLE',   unit: 'PCS', unitCost: '285.00' },
  { key: 'COOLANT',    name: 'Water Soluble Cutting Coolant',                materialType: 'CONSUMABLE',   unit: 'LTR', unitCost: '165.00' },
]

// ── Purchase orders and what was received against them ───────────────────────────────────────────────────────────
type Line = { key: string; qty: number; price: number }
type PoDef = { vendor: string; poDays: number; deliveryDays: number; notes: string; lines: Line[] }
const POS: PoDef[] = [
  {
    vendor: 'VND011', poDays: 14, deliveryDays: -9, notes: 'Bright bar and plate stock for the monthly shaft and flange orders.',
    lines: [
      { key: 'EN8_50', qty: 1500, price: 78 }, { key: 'EN24_40', qty: 800, price: 96 },
      { key: 'SS304_32', qty: 500, price: 235 }, { key: 'MS_PL12', qty: 1200, price: 62 },
    ],
  },
  {
    vendor: 'VND012', poDays: 10, deliveryDays: -3, notes: 'Pre-cut blanks for pulley and bush jobs; aluminium to be delivered in two lots.',
    lines: [
      { key: 'EN8_50_CUT', qty: 120, price: 1210 }, { key: 'EN19_60_CUT', qty: 80, price: 1050 },
      { key: 'BRASS_30_CUT', qty: 150, price: 540 }, { key: 'AL6061_60', qty: 400, price: 310 },
    ],
  },
  {
    vendor: 'VND013', poDays: 3, deliveryDays: 4, notes: 'Monthly consumables.',
    lines: [{ key: 'CNMG', qty: 500, price: 285 }, { key: 'COOLANT', qty: 200, price: 165 }],
  },
]

type Receipt = {
  po: number; daysAgo: number; challanNo: string; vehicleNo: string; notes: string
  lines: { key: string; received: number; rejected?: number; reason?: string; supplierLotNo: string; location: string }[]
}
const RECEIPTS: Receipt[] = [
  {
    po: 0, daysAgo: 9, challanNo: 'SGST/25-26/1187', vehicleNo: 'GJ-03-BT-4471', notes: 'Full supply received; SS 304 inspected on arrival.',
    lines: [
      { key: 'EN8_50', received: 1500, supplierLotNo: 'HT-88213', location: 'Bar Rack A-1' },
      { key: 'EN24_40', received: 800, supplierLotNo: 'HT-88307', location: 'Bar Rack A-2' },
      { key: 'SS304_32', received: 500, rejected: 20, reason: 'Surface pitting found on 20 kg during incoming inspection', supplierLotNo: 'HT-SS-4102', location: 'Bar Rack B-1' },
      { key: 'MS_PL12', received: 1200, supplierLotNo: 'MS-77654', location: 'Plate Yard 1' },
    ],
  },
  {
    po: 1, daysAgo: 6, challanNo: 'GBA/2025/0342', vehicleNo: 'GJ-03-AX-9026', notes: 'First lot: cut pieces. Remaining EN19 and aluminium to follow.',
    lines: [
      { key: 'EN8_50_CUT', received: 120, supplierLotNo: 'EN8-C-2231', location: 'Cut Piece Rack C-1' },
      { key: 'EN19_60_CUT', received: 50, supplierLotNo: 'EN19-C-1187', location: 'Cut Piece Rack C-2' },
      { key: 'BRASS_30_CUT', received: 150, supplierLotNo: 'BR-C-0956', location: 'Cut Piece Rack C-3' },
    ],
  },
  {
    po: 1, daysAgo: 2, challanNo: 'GBA/2025/0359', vehicleNo: 'GJ-03-AX-9026', notes: 'Second lot: balance EN19 and part supply of aluminium bar.',
    lines: [
      { key: 'EN19_60_CUT', received: 30, supplierLotNo: 'EN19-C-1201', location: 'Cut Piece Rack C-2' },
      { key: 'AL6061_60', received: 250, supplierLotNo: 'AL-6061-5520', location: 'Bar Rack B-3' },
    ],
  },
]

const main = async () => {
  await rootDb.transaction(async (tx) => {
    // Needs the migrations: stop with a clear message instead of a column error half-way through
    const cols = await tx.execute(sql`select column_name from information_schema.columns where table_name = 'materials' and column_name in ('weight_per_piece_kg', 'owner_type')`)
    if (cols.length < 2) throw new Error('The materials table has no weight_per_piece_kg / owner_type yet — run `bun run db:migrate` (migrations 0017 and 0018) first.')

    const already = await tx.select({ name: schema.materials.name }).from(schema.materials)
      .where(inArray(schema.materials.name, MATERIALS.map(m => m.name)))
    if (already.length) throw new Error(`Already seeded (${already.length} of these materials exist) — nothing written.`)

    const [admin] = await tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.role, 'ADMIN')).limit(1)
    const createdBy = admin?.id ?? null

    // Vendors
    const vendorId: Record<string, string> = {}
    for (const v of VENDORS) {
      const [found] = await tx.select({ id: schema.vendors.id }).from(schema.vendors).where(eq(schema.vendors.code, v.code)).limit(1)
      if (found) { vendorId[v.code] = found.id; continue }
      const [created] = await tx.insert(schema.vendors).values({ ...v, isActive: true }).returning({ id: schema.vendors.id })
      vendorId[v.code] = created.id
    }

    // Materials — codes come from the same MI### sequence the app uses
    const mat: Record<string, { id: string; code: string; unit: string }> = {}
    for (const m of MATERIALS) {
      const code = await nextMaterialCode(tx)
      const [created] = await tx.insert(schema.materials).values({
        code, name: m.name, materialType: m.materialType, unit: m.unit, ownerType: 'OWN',
        weightPerPieceKg: m.weightPerPieceKg ?? null, unitCost: m.unitCost, isActive: true,
      }).returning({ id: schema.materials.id })
      mat[m.key] = { id: created.id, code, unit: m.unit }
    }
    log(`Created ${MATERIALS.length} materials (${mat[MATERIALS[0].key].code} … ${mat[MATERIALS[MATERIALS.length - 1].key].code}).`)

    // Purchase orders (all start SENT; receipts below move them to PARTIAL / RECEIVED)
    const po: { id: string; poNo: string; items: Record<string, { id: string; qty: number; received: number }> }[] = []
    for (const def of POS) {
      const poNo = await nextDocNo(tx, 'PURCHASE_ORDER')
      const subtotal = def.lines.reduce((s, l) => s + l.qty * l.price, 0)
      const [created] = await tx.insert(schema.purchaseOrders).values({
        poNo, vendorId: vendorId[def.vendor], poType: 'MATERIAL', status: 'SENT', poDate: daysAgo(def.poDays),
        expectedDelivery: def.deliveryDays < 0 ? daysAgo(-def.deliveryDays) : daysAhead(def.deliveryDays),
        notes: def.notes, createdBy, totalAmount: String(round2(subtotal * 1.18)), taxAmount: String(round2(subtotal * 0.18)),
      }).returning({ id: schema.purchaseOrders.id })
      const items: Record<string, { id: string; qty: number; received: number }> = {}
      for (const l of def.lines) {
        const [item] = await tx.insert(schema.poItems).values({
          poId: created.id, materialId: mat[l.key].id, qty: String(l.qty), unitPrice: String(l.price), taxPct: '18',
        }).returning({ id: schema.poItems.id })
        items[l.key] = { id: item.id, qty: l.qty, received: 0 }
      }
      po.push({ id: created.id, poNo, items })
    }
    log(`Created ${po.length} purchase orders (${po.map(p => p.poNo).join(', ')}).`)

    // Goods receipts → GRN + lot + stock ledger per accepted line, PO line received qty, PO status
    for (const r of RECEIPTS) {
      const p = po[r.po]
      const grnNo = await nextDocNo(tx, 'GRN')
      const receivedDate = daysAgo(r.daysAgo)
      const [grn] = await tx.insert(schema.goodsReceipts).values({
        grnNo, poId: p.id, vendorId: vendorId[POS[r.po].vendor], receivedDate,
        vehicleNo: r.vehicleNo, challanNo: r.challanNo, notes: r.notes, createdBy,
      }).returning({ id: schema.goodsReceipts.id })

      for (const l of r.lines) {
        const accepted = l.received - (l.rejected ?? 0)
        let lotId: string | null = null
        if (accepted > 0) {
          const [lot] = await tx.insert(schema.materialLots).values({
            lotNo: await nextDocNo(tx, 'LOT'), materialId: mat[l.key].id, grId: grn.id,
            qtyReceived: String(l.received), qtyAvailable: String(accepted), unit: mat[l.key].unit,
            supplierLotNo: l.supplierLotNo, storageLocation: l.location, status: 'AVAILABLE', createdAt: receivedDate,
          }).returning({ id: schema.materialLots.id })
          lotId = lot.id
          const [bal] = await tx.select({ b: sql<string>`coalesce(sum(${schema.stockLedger.qty}), 0)` })
            .from(schema.stockLedger).where(eq(schema.stockLedger.materialId, mat[l.key].id))
          await tx.insert(schema.stockLedger).values({
            materialId: mat[l.key].id, lotId, txnType: 'RECEIPT', qty: String(accepted), referenceId: grn.id, referenceType: 'GRN',
            txnDate: receivedDate, balanceAfter: String(Number(bal.b) + accepted), createdBy,
          })
        }
        await tx.insert(schema.grItems).values({
          grId: grn.id, poItemId: p.items[l.key].id, qtyReceived: String(l.received), qtyAccepted: String(accepted),
          qtyRejected: String(l.rejected ?? 0), rejectionReason: l.reason ?? null, lotId,
        })
        p.items[l.key].received += l.received
        await tx.update(schema.poItems).set({ qtyReceived: String(p.items[l.key].received) }).where(eq(schema.poItems.id, p.items[l.key].id))
      }
      const complete = Object.values(p.items).every(i => i.received >= i.qty)
      await tx.update(schema.purchaseOrders).set({ status: complete ? 'RECEIVED' : 'PARTIAL' }).where(eq(schema.purchaseOrders.id, p.id))
      log(`Booked ${grnNo} against ${p.poNo} (${r.lines.length} lines) → PO ${complete ? 'RECEIVED' : 'PARTIAL'}.`)
    }
  })
  log('Done.')
}

main()
  .catch((e) => { console.error(`\nSeed stopped: ${e instanceof Error ? e.message : e}`); process.exitCode = 1 })
  .finally(() => client.end())
