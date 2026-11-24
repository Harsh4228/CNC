// Customer onboarding (feature #23): sample data a trial company can load with one click to try the app before
// entering its own — a few machines, a customer, a vendor, materials, operations and one released item with an
// approved routing. Every record is marked "SAMPLE" (codes SMP-…, names "(sample)") so it is easy to tell apart and
// to remove again: Remove takes out what is still unused and deactivates the rest. Through `db` only (this
// company's database).
import { eq, inArray, like } from 'drizzle-orm'
import { db } from '@/config/database'
import { machines, customers, vendors, materials, operations, items, itemRoutings, routingOperations, systemConfigs } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { writeAudit } from '@/services/auditLog'
import { currentTenant } from '@/platform/context'
import { upsertConfig } from './admin.helpers'

const MARK = 'onboarding.sample_data'
export const SAMPLE_PREFIX = 'SMP-'

export const sampleDataLoaded = async () => {
  const [row] = await db.select({ v: systemConfigs.configValue }).from(systemConfigs).where(eq(systemConfigs.configKey, MARK)).limit(1)
  return row?.v === 'loaded'
}

export const loadSampleData = async (userId?: string) => {
  if (await sampleDataLoaded()) throw new AppError('The sample data is already loaded', 409)
  const max = currentTenant().maxMachines
  const counts = await db.transaction(async (tx) => {
    const machineDefs = [
      { code: 'SMP-VMC1', name: 'VMC 850 (sample)', machineType: 'VMC' as const, manufacturer: 'Sample', location: 'Bay A' },
      { code: 'SMP-LAT1', name: 'CNC lathe (sample)', machineType: 'LATHE' as const, manufacturer: 'Sample', location: 'Bay B' },
    ]
    // A trial plan with a machine limit: only as many sample machines as still fit
    const active = (await tx.select({ id: machines.id }).from(machines).where(eq(machines.isActive, true))).length
    const room = max == null ? machineDefs.length : Math.max(0, max - active)
    const ms = room ? await tx.insert(machines).values(machineDefs.slice(0, room).map(m => ({ ...m, currentStatus: 'IDLE' as const, isActive: true, shiftCapacityHours: '8.00' }))).returning({ id: machines.id, code: machines.code }) : []
    await tx.insert(customers).values({ code: 'SMP-CUST', name: 'Sample Auto Parts (sample)', contactPerson: 'Ravi Shah', city: 'Rajkot', state: 'Gujarat', creditTermsDays: 30 })
    await tx.insert(vendors).values({ code: 'SMP-VEND', name: 'Sample Steels (sample)', vendorType: 'MATERIAL', leadTimeDays: 5, rating: 4 })
    await tx.insert(materials).values([
      { code: 'SMP-EN8', name: 'EN8 round bar Ø40 (sample)', materialType: 'RAW_MATERIAL', unit: 'kg', unitCost: '82.00' },
      { code: 'SMP-OIL', name: 'Cutting oil (sample)', materialType: 'CONSUMABLE', unit: 'liters', unitCost: '180.00' },
    ])
    const ops = await tx.insert(operations).values([
      { code: 'SMP-TURN', name: 'CNC turning (sample)', operationType: 'MACHINING' },
      { code: 'SMP-MILL', name: 'VMC milling (sample)', operationType: 'MACHINING' },
      { code: 'SMP-INSP', name: 'Final inspection (sample)', operationType: 'INSPECTION' },
    ]).returning({ id: operations.id, code: operations.code })
    const [item] = await tx.insert(items).values({ code: 'SMP-SHAFT', name: 'Drive shaft (sample)', status: 'RELEASED' }).returning({ id: items.id })
    const [routing] = await tx.insert(itemRoutings).values({ itemId: item.id, isActive: true, approvedAt: new Date(), approvedBy: userId ?? null })
      .returning({ id: itemRoutings.id })
    const opId = (code: string) => ops.find(o => o.code === code)!.id
    await tx.insert(routingOperations).values([
      { routingId: routing.id, operationId: opId('SMP-TURN'), sequence: 10, machineType: 'LATHE', setupTimeMin: '30', cycleTimeMin: '4' },
      { routingId: routing.id, operationId: opId('SMP-MILL'), sequence: 20, machineType: 'VMC', setupTimeMin: '45', cycleTimeMin: '6' },
      { routingId: routing.id, operationId: opId('SMP-INSP'), sequence: 30, setupTimeMin: '0', cycleTimeMin: '1' },
    ])
    await writeAudit(tx, { userId, action: 'SAMPLE_DATA_LOADED', entityType: 'system_config', entityId: null, newValues: { machines: ms.length } })
    return { machines: ms.length, customers: 1, vendors: 1, materials: 2, operations: 3, items: 1 }
  })
  await upsertConfig(MARK, 'loaded', 'ONBOARDING', userId)
  return counts
}

/**
 * Removes the sample records. Anything already used by real work (a work order on the sample item, a job on a
 * sample machine…) cannot be deleted without breaking that work, so it is deactivated instead.
 */
export const removeSampleData = async (userId?: string) => {
  const result = { removed: 0, deactivated: 0 }
  const tryDelete = async (fn: () => Promise<number>, deactivate: () => Promise<number>) => {
    try {
      // Each delete in its own savepoint: a reference from real data rolls back only that one
      result.removed += await db.transaction(async () => fn())
    } catch {
      result.deactivated += await deactivate()
    }
  }
  const sampleItems = await db.select({ id: items.id }).from(items).where(like(items.code, `${SAMPLE_PREFIX}%`))
  const routingIds = sampleItems.length
    ? (await db.select({ id: itemRoutings.id }).from(itemRoutings).where(inArray(itemRoutings.itemId, sampleItems.map(i => i.id)))).map(r => r.id)
    : []
  await tryDelete(async () => {
    if (routingIds.length) await db.delete(routingOperations).where(inArray(routingOperations.routingId, routingIds))
    if (routingIds.length) await db.delete(itemRoutings).where(inArray(itemRoutings.id, routingIds))
    return (await db.delete(items).where(like(items.code, `${SAMPLE_PREFIX}%`)).returning({ id: items.id })).length
  }, async () => (await db.update(items).set({ isActive: false }).where(like(items.code, `${SAMPLE_PREFIX}%`)).returning({ id: items.id })).length)
  // Same for each master: delete what nothing points at, otherwise switch it off
  const masters = [
    { del: () => db.delete(operations).where(like(operations.code, `${SAMPLE_PREFIX}%`)).returning({ id: operations.id }), off: () => db.update(operations).set({ isActive: false }).where(like(operations.code, `${SAMPLE_PREFIX}%`)).returning({ id: operations.id }) },
    { del: () => db.delete(machines).where(like(machines.code, `${SAMPLE_PREFIX}%`)).returning({ id: machines.id }), off: () => db.update(machines).set({ isActive: false }).where(like(machines.code, `${SAMPLE_PREFIX}%`)).returning({ id: machines.id }) },
    { del: () => db.delete(customers).where(like(customers.code, `${SAMPLE_PREFIX}%`)).returning({ id: customers.id }), off: () => db.update(customers).set({ isActive: false }).where(like(customers.code, `${SAMPLE_PREFIX}%`)).returning({ id: customers.id }) },
    { del: () => db.delete(vendors).where(like(vendors.code, `${SAMPLE_PREFIX}%`)).returning({ id: vendors.id }), off: () => db.update(vendors).set({ isActive: false }).where(like(vendors.code, `${SAMPLE_PREFIX}%`)).returning({ id: vendors.id }) },
    { del: () => db.delete(materials).where(like(materials.code, `${SAMPLE_PREFIX}%`)).returning({ id: materials.id }), off: () => db.update(materials).set({ isActive: false }).where(like(materials.code, `${SAMPLE_PREFIX}%`)).returning({ id: materials.id }) },
  ]
  for (const m of masters) await tryDelete(async () => (await m.del()).length, async () => (await m.off()).length)
  await upsertConfig(MARK, 'removed', 'ONBOARDING', userId)
  await writeAudit(db, { userId, action: 'SAMPLE_DATA_REMOVED', entityType: 'system_config', entityId: null, newValues: result })
  return result
}
