// Excel import of master data, step 3 (database): loads the references and existing codes the file needs, checks
// every row (masterImportRows.ts) and — when asked — writes all rows in ONE transaction through the same create /
// update rules as the normal forms (masterWrites.ts), so imported records are identical to hand-made ones.
// A dry run writes nothing. Any error on a real run rolls everything back.
import { count, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { vendors, machines, items, materials, tools, cuttingInserts, gauges, operations, scrapTypes } from '@/db/schema'
import { insertVendor } from '@/modules/master/vendorCode'
import { newOperationValues } from '@/modules/master/operationCode'
import { AppError } from '@/middleware/errorHandler'
import { currentTenant } from '@/platform/context'
import { auditInTx } from '@/modules/auth/audit'
import type { Db } from '@/modules/engineering/drawingLinks'
import type { MachineInsert, ItemInsert, MaterialInsert, ToolInsert } from './master.types'
import { MASTER_SPECS, type MasterKey, type RefKind } from './masterImportSpecs'
import { readMasterSheet } from './masterImportExcel'
import {
  checkRows, applyMachineLimit, countRows, type ExistingRecord, type ImportMode, type RefLists, type RefRecord, type RowResult,
} from './masterImportRows'
import { insertItem, insertMachine, insertMaterial, itemUpdateValues, materialUpdateValues, newToolValues, updateMachineFields } from './masterWrites'
import type { ItemType } from './itemCode'

type Row = Record<string, unknown>
type CodeTable = typeof vendors | typeof vendors | typeof machines | typeof items | typeof materials | typeof tools
  | typeof cuttingInserts | typeof gauges | typeof operations

interface Writer {
  table: CodeTable
  create: (tx: Db, data: Row) => Promise<string>
  update: (tx: Db, id: string, data: Row) => Promise<void>
}

/** Simple masters: the normal create route inserts the validated body as it is. */
const plain = <T extends CodeTable>(table: T, stampUpdatedAt = false): Writer => ({
  table,
  create: async (tx, data) => {
    const [r] = await tx.insert(table).values(data as never).returning({ code: table.code })
    return r.code
  },
  update: async (tx, id, data) => {
    await tx.update(table).set((stampUpdatedAt ? { ...data, updatedAt: new Date() } : data) as never).where(eq(table.id, id))
  },
})

const WRITERS: Record<MasterKey, Writer> = {
  // Customers are vendors (one table); a row without a code gets the next V####
  customers: { ...plain(vendors, true), create: async (tx, data) => (await insertVendor(tx, data as never)).code },
  vendors: { ...plain(vendors, true), create: async (tx, data) => (await insertVendor(tx, data as never)).code },
  gauges: plain(gauges),
  // A row without a code gets the next OP-####
  operations: {
    ...plain(operations),
    create: async (tx, data) => {
      const [r] = await tx.insert(operations).values(await newOperationValues(tx, data as never)).returning({ code: operations.code })
      return r.code
    },
  },
  'cutting-inserts': plain(cuttingInserts, true),
  tools: {
    table: tools,
    create: async (tx, data) => {
      const [r] = await tx.insert(tools).values(newToolValues(data as ToolInsert)).returning({ code: tools.code })
      return r.code
    },
    update: async (tx, id, data) => { await tx.update(tools).set(data as Partial<ToolInsert>).where(eq(tools.id, id)) },
  },
  machines: {
    table: machines,
    create: async (tx, data) => {
      await insertMachine(tx, data as MachineInsert)
      return String(data.code)
    },
    update: async (tx, id, data) => { await updateMachineFields(tx, id, data as Partial<MachineInsert>) },
  },
  materials: {
    table: materials,
    create: async (tx, data) => (await insertMaterial(tx, data as Omit<MaterialInsert, 'code' | 'ownerType'>)).code,
    update: async (tx, id, data) => {
      const [current] = await tx.select({ unit: materials.unit }).from(materials).where(eq(materials.id, id)).limit(1)
      if (!current) throw new AppError('A material in the file was removed meanwhile — check the file again', 409)
      await tx.update(materials).set(materialUpdateValues(data as Partial<MaterialInsert>, current.unit)).where(eq(materials.id, id))
    },
  },
  items: {
    table: items,
    create: async (tx, data) => (await insertItem(tx, data as Omit<ItemInsert, 'code' | 'itemType'> & { itemType: ItemType })).code,
    update: async (tx, id, data) => {
      const [current] = await tx.select({ itemType: items.itemType, startFrom: items.startFrom, boughtPricePerPiece: items.boughtPricePerPiece })
        .from(items).where(eq(items.id, id)).limit(1)
      if (!current) throw new AppError('An item in the file was removed meanwhile — check the file again', 409)
      const fields = itemUpdateValues(current, data as Partial<ItemInsert>)
      if (Object.keys(fields).length) await tx.update(items).set(fields).where(eq(items.id, id))
    },
  },
}

const REF_TABLES: Record<RefKind, typeof vendors | typeof materials | typeof scrapTypes> = {
  customer: vendors, material: materials, scrapType: scrapTypes,
}

/** Only the reference lists the file actually uses */
const loadRefs = async (kinds: RefKind[]): Promise<RefLists> => {
  const lists = await Promise.all(kinds.map(async k => {
    const t = REF_TABLES[k]
    const rows: RefRecord[] = await db.select({ id: t.id, code: t.code, name: t.name }).from(t)
    return [k, rows] as const
  }))
  return Object.fromEntries(lists)
}

/** Records with the codes the file mentions, by lower-case code */
const loadExisting = async (master: MasterKey, codes: string[]) => {
  const map = new Map<string, ExistingRecord>()
  if (!codes.length) return map
  const t = WRITERS[master].table
  const lower = [...new Set(codes.map(c => c.toLowerCase()))]
  const rows = master === 'items'
    ? await db.select({ id: items.id, code: items.code, isActive: items.isActive, itemType: items.itemType }).from(items)
      .where(inArray(sql`lower(${items.code})`, lower))
    : await db.select({ id: t.id, code: t.code, isActive: t.isActive }).from(t).where(inArray(sql`lower(${t.code})`, lower))
  for (const r of rows) map.set(r.code.toLowerCase(), r)
  return map
}

/** Free places for active machines under the plan (null = no limit) */
const machineSlots = async () => {
  const max = currentTenant().maxMachines
  if (max == null) return { free: null, max: null }
  const [{ n }] = await db.select({ n: count() }).from(machines).where(eq(machines.isActive, true))
  return { free: Math.max(0, max - Number(n)), max }
}

const isUniqueViolation = (err: unknown) => {
  const e = err as { code?: string; cause?: { code?: string } }
  return e?.code === '23505' || e?.cause?.code === '23505'
}

export interface ImportOptions {
  master: MasterKey
  file: Buffer
  fileName: string
  dryRun: boolean
  mode: ImportMode
  /** Real run only: save the rows without errors and skip the others */
  onlyValid: boolean
  userId: string
  ip: string | null
}

const publicRow = ({ data: _d, existingId: _e, active: _a, wasActive: _w, ...r }: RowResult) => r

export const importMaster = async (o: ImportOptions) => {
  const spec = MASTER_SPECS[o.master]
  const { rows: sheetRows, headerKeys, unknownHeaders } = await readMasterSheet(spec, o.file)

  const refKinds = spec.columns.filter(c => c.ref && headerKeys.includes(c.key)).map(c => c.ref!)
  const codes = sheetRows.map(r => r.values.code?.trim()).filter((c): c is string => !!c)
  const [refs, existing] = await Promise.all([loadRefs(refKinds), loadExisting(o.master, codes)])

  let rows = checkRows({ spec, rows: sheetRows, headerKeys, refs, existing, mode: o.mode })
  if (o.master === 'machines') {
    const { free, max } = await machineSlots()
    rows = applyMachineLimit(rows, free, max)
  }
  const counts = countRows(rows)
  const result = { rows: rows.map(publicRow), counts, mode: o.mode, unknownHeaders, applied: false, saved: { created: 0, updated: 0 } }
  if (o.dryRun) return result

  if (counts.errors && !o.onlyValid) throw new AppError(`Fix the ${counts.errors} row(s) with errors and upload again, or import only the valid rows`, 422)
  const toWrite = rows.filter(r => r.status !== 'ERROR' && r.data)
  if (!toWrite.length) throw new AppError('No valid rows to import', 422)

  const writer = WRITERS[o.master]
  try {
    const saved = await db.transaction(async (tx) => {
      const created: string[] = []
      const updated: string[] = []
      for (const r of toWrite) {
        if (r.status === 'UPDATE' && r.existingId) {
          if (Object.keys(r.data!).length) await writer.update(tx, r.existingId, r.data!)
          updated.push(r.key)
        } else {
          created.push(await writer.create(tx, r.data!))
        }
      }
      await auditInTx(tx, {
        userId: o.userId, action: 'MASTER_IMPORTED', entityType: spec.key, entityId: null, ipAddress: o.ip,
        newValues: {
          file: o.fileName.slice(0, 200), mode: o.mode, created: created.length, updated: updated.length, skipped: counts.errors,
          createdCodes: created.slice(0, 500), updatedCodes: updated.slice(0, 500),
        },
      })
      return { created: created.length, updated: updated.length }
    })
    return { ...result, applied: true, saved }
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError('A code in the file was added by someone else meanwhile — check the file again', 409)
    throw err
  }
}
