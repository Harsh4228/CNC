// Starting data of a new company database: what every shop needs before its first login (no demo data).
// Runs inside runInTenant, so `db` is the new company's database. Roles come from the migrations (0011).
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import * as schema from '@/db/schema'
import { initializeSequences } from '@/utils/numberSequence'
import { generateEmployeeId } from '@/modules/hr/roles'

export interface SeedCompany {
  name: string
  gstNumber?: string | null
  address?: string | null
  phone?: string | null
  email?: string | null
}

export interface SeedAdmin { name: string; email: string; phone?: string | null; passwordHash: string }

const COST_HEADS = [
  { code: 'ELEC', name: 'Electricity', category: 'ENERGY', basis: 'PER_KWH', description: 'Rate per unit (kWh); hourly cost = rated kW × load % × rate' },
  { code: 'MAINT', name: 'Maintenance', category: 'MAINTENANCE', basis: 'PER_MONTH' },
  { code: 'SPARES', name: 'Spare Parts', category: 'MAINTENANCE', basis: 'PER_MONTH' },
  { code: 'AMC', name: 'Annual Maintenance Contract', category: 'MAINTENANCE', basis: 'PER_YEAR' },
  { code: 'LUBE-OIL', name: 'Lubricating / Slideway Oil', category: 'LUBRICATION', basis: 'PER_MONTH' },
  { code: 'COOLANT', name: 'Coolant', category: 'CONSUMABLE', basis: 'PER_MONTH' },
  { code: 'CONSUM', name: 'Other Consumables', category: 'CONSUMABLE', basis: 'PER_MONTH' },
  { code: 'AIR', name: 'Compressed Air', category: 'ENERGY', basis: 'PER_MONTH' },
  { code: 'OPERATOR', name: 'Operator Labour', category: 'LABOUR', basis: 'PER_HOUR' },
  { code: 'OVERHEAD', name: 'Floor Space / Overheads', category: 'OVERHEAD', basis: 'PER_MONTH' },
  { code: 'INSURANCE', name: 'Insurance', category: 'INSURANCE', basis: 'PER_YEAR' },
] as const

const REJECT_REASONS = [
  { code: 'REJ001', description: 'Oversize', category: 'DIMENSION' },
  { code: 'REJ002', description: 'Undersize', category: 'DIMENSION' },
  { code: 'REJ003', description: 'Surface Finish Not OK', category: 'MACHINING' },
  { code: 'REJ004', description: 'Wrong Material', category: 'MATERIAL' },
  { code: 'REJ005', description: 'Tool Mark', category: 'TOOL_WEAR' },
  { code: 'REJ006', description: 'Setup Error', category: 'SETUP' },
] as const

/** Fills an empty company database; returns the admin's username. Safe to re-run (skips what exists). */
export const seedTenant = async (company: SeedCompany, admin: SeedAdmin): Promise<{ username: string }> => {
  if (!(await db.select({ id: schema.shifts.id }).from(schema.shifts).limit(1)).length) {
    await db.insert(schema.shifts).values([
      { name: 'Day', startTime: '08:30', endTime: '20:30', breakMinutes: 60, breakStart: '12:30', breakEnd: '13:30', isActive: true },
      { name: 'Night', startTime: '20:30', endTime: '08:30', breakMinutes: 60, breakStart: '00:30', breakEnd: '01:30', isActive: true },
    ])
  }
  if (!(await db.select({ id: schema.costHeads.id }).from(schema.costHeads).limit(1)).length) {
    await db.insert(schema.costHeads).values(COST_HEADS.map(c => ({ ...c })) as typeof schema.costHeads.$inferInsert[])
  }
  if (!(await db.select({ id: schema.rejectReasons.id }).from(schema.rejectReasons).limit(1)).length) {
    await db.insert(schema.rejectReasons).values(REJECT_REASONS.map(r => ({ ...r, isActive: true })) as typeof schema.rejectReasons.$inferInsert[])
  }

  const configs: Record<string, string> = {
    COMPANY_NAME: company.name,
    COMPANY_GST: company.gstNumber ?? '',
    COMPANY_ADDRESS: company.address ?? '',
    COMPANY_PHONE: company.phone ?? '',
    COMPANY_EMAIL: company.email ?? '',
    CURRENCY: 'INR',
    DEFAULT_GST_RATE: '18',
    ALERT_LOW_TOOL_LIFE_PCT: '20',
    ALERT_LOW_STOCK_PCT: '110',
  }
  await db.insert(schema.systemConfigs)
    .values(Object.entries(configs).map(([configKey, configValue]) => ({
      configKey, configValue, category: configKey.startsWith('COMPANY') || configKey === 'CURRENCY' ? 'COMPANY' : 'SYSTEM',
    })))
    .onConflictDoNothing()

  await initializeSequences()

  const email = admin.email.trim().toLowerCase()
  const [existing] = await db.select({ username: schema.users.username }).from(schema.users)
    .where(eq(schema.users.email, email)).limit(1)
  if (existing?.username) return { username: existing.username }

  return db.transaction(async (tx) => {
    const username = await generateEmployeeId(tx, 'ADMIN')
    const [employee] = await tx.insert(schema.employees)
      .values({ code: username, name: admin.name, designation: 'Administrator', phone: admin.phone ?? null, isActive: true })
      .returning({ id: schema.employees.id })
    const [user] = await tx.insert(schema.users)
      .values({
        username, email, passwordHash: admin.passwordHash, role: 'ADMIN', employeeId: employee.id,
        // They chose this password at sign-up: no forced change
        mustChangePassword: false, isActive: true,
      })
      .returning({ id: schema.users.id })
    await tx.update(schema.employees).set({ userId: user.id }).where(eq(schema.employees.id, employee.id))
    return { username }
  })
}
