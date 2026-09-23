/**
 * Database seed script for CNC MES system.
 * Populates the database with realistic sample data for a CNC machine shop.
 *
 * Run with: bun run src/db/seed.ts
 */

import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import bcrypt from 'bcryptjs'
import * as schema from './schema'
import { eq } from 'drizzle-orm'

// ─── DB Connection (bypasses the env.ts validator for seeding convenience) ─────
const DATABASE_URL = process.env.DATABASE_URL
if (!DATABASE_URL) {
  console.error('ERROR: DATABASE_URL environment variable is not set.')
  process.exit(1)
}

const client = postgres(DATABASE_URL, { max: 5 })
const db = drizzle(client, { schema })

// ─── Helpers ──────────────────────────────────────────────────────────────────

function log(msg: string) {
  console.log(`[seed] ${msg}`)
}

async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 12)
}

// ─── Main Seed Function ───────────────────────────────────────────────────────

export async function seed() {
  log('Starting database seed...')

  // ── 1. Shifts ──────────────────────────────────────────────────────────────
  log('Seeding shifts...')
  const existingShifts = await db.select().from(schema.shifts)
  let shiftMorningId: string
  let shiftAfternoonId: string
  let shiftNightId: string

  if (existingShifts.length === 0) {
    const [shiftMorning] = await db
      .insert(schema.shifts)
      .values({ name: 'Morning', startTime: '06:00', endTime: '14:00', breakMinutes: 30, isActive: true })
      .returning()
    const [shiftAfternoon] = await db
      .insert(schema.shifts)
      .values({ name: 'Afternoon', startTime: '14:00', endTime: '22:00', breakMinutes: 30, isActive: true })
      .returning()
    const [shiftNight] = await db
      .insert(schema.shifts)
      .values({ name: 'Night', startTime: '22:00', endTime: '06:00', breakMinutes: 30, isActive: true })
      .returning()
    shiftMorningId = shiftMorning.id
    shiftAfternoonId = shiftAfternoon.id
    shiftNightId = shiftNight.id
    log('  Created 3 shifts.')
  } else {
    shiftMorningId = existingShifts.find((s) => s.name === 'Morning')?.id ?? existingShifts[0].id
    shiftAfternoonId = existingShifts.find((s) => s.name === 'Afternoon')?.id ?? existingShifts[0].id
    shiftNightId = existingShifts.find((s) => s.name === 'Night')?.id ?? existingShifts[0].id
    log('  Shifts already exist, skipping.')
  }

  // ── 1b. Cost Heads ─────────────────────────────────────────────────────────
  log('Seeding cost heads...')
  const existingCostHeads = await db.select().from(schema.costHeads)
  if (existingCostHeads.length === 0) {
    const costHeadDefs = [
      { code: 'ELEC', name: 'Electricity', category: 'ENERGY' as const, basis: 'PER_KWH' as const, description: 'Rate per unit (kWh); hourly cost = rated kW × load % × rate' },
      { code: 'MAINT', name: 'Maintenance', category: 'MAINTENANCE' as const, basis: 'PER_MONTH' as const },
      { code: 'SPARES', name: 'Spare Parts', category: 'MAINTENANCE' as const, basis: 'PER_MONTH' as const },
      { code: 'AMC', name: 'Annual Maintenance Contract', category: 'MAINTENANCE' as const, basis: 'PER_YEAR' as const },
      { code: 'GREASE', name: 'Grease', category: 'LUBRICATION' as const, basis: 'PER_MONTH' as const },
      { code: 'LUBE-OIL', name: 'Lubricating / Slideway Oil', category: 'LUBRICATION' as const, basis: 'PER_MONTH' as const },
      { code: 'HYD-OIL', name: 'Hydraulic Oil', category: 'LUBRICATION' as const, basis: 'PER_MONTH' as const },
      { code: 'COOLANT', name: 'Coolant', category: 'CONSUMABLE' as const, basis: 'PER_MONTH' as const },
      { code: 'CONSUM', name: 'Other Consumables', category: 'CONSUMABLE' as const, basis: 'PER_MONTH' as const },
      { code: 'AIR', name: 'Compressed Air', category: 'ENERGY' as const, basis: 'PER_MONTH' as const },
      { code: 'OPERATOR', name: 'Operator Labour', category: 'LABOUR' as const, basis: 'PER_HOUR' as const },
      { code: 'OVERHEAD', name: 'Floor Space / Overheads', category: 'OVERHEAD' as const, basis: 'PER_MONTH' as const },
      { code: 'INSURANCE', name: 'Insurance', category: 'INSURANCE' as const, basis: 'PER_YEAR' as const },
    ]
    await db.insert(schema.costHeads).values(costHeadDefs)
    log(`  Created ${costHeadDefs.length} cost heads.`)
  } else {
    log('  Cost heads already exist, skipping.')
  }

  // ── 2. Machines ────────────────────────────────────────────────────────────
  log('Seeding machines...')
  const existingMachines = await db.select().from(schema.machines)
  const machineMap: Record<string, string> = {}

  if (existingMachines.length === 0) {
    const machineDefs = [
      { code: 'VMC-001', name: 'Mazak VMC', machineType: 'VMC' as const, manufacturer: 'Mazak', location: 'Bay A' },
      { code: 'VMC-002', name: 'BFW VMC', machineType: 'VMC' as const, manufacturer: 'BFW', location: 'Bay A' },
      { code: 'LAT-001', name: 'Jyoti CNC Lathe', machineType: 'LATHE' as const, manufacturer: 'Jyoti CNC', location: 'Bay B' },
      { code: 'DRL-001', name: 'Radial Drilling Machine', machineType: 'DRILLING' as const, manufacturer: 'Bharat Fritz Werner', location: 'Bay B' },
      { code: 'INS-001', name: 'CMM Machine', machineType: 'INSPECTION' as const, manufacturer: 'Hexagon', location: 'QC Lab' },
    ]

    for (const m of machineDefs) {
      const [created] = await db
        .insert(schema.machines)
        .values({ ...m, currentStatus: 'IDLE', isActive: true, shiftCapacityHours: '8.00' })
        .returning()
      machineMap[m.code] = created.id
    }
    log(`  Created ${machineDefs.length} machines.`)
  } else {
    for (const m of existingMachines) {
      machineMap[m.code] = m.id
    }
    log('  Machines already exist, skipping.')
  }

  // ── 3. Customers ───────────────────────────────────────────────────────────
  log('Seeding customers...')
  const existingCustomers = await db.select().from(schema.customers)
  const customerMap: Record<string, string> = {}

  if (existingCustomers.length === 0) {
    const customerDefs = [
      {
        code: 'CUST001',
        name: 'Tata Motors Ltd',
        contactPerson: 'Rajan Mehta',
        phone: '9820001234',
        email: 'rajan.mehta@tatamotors.com',
        address: '1 Bombay House, Bruce Street',
        city: 'Mumbai',
        state: 'Maharashtra',
        gstNumber: '27AABCT1332L1ZV',
        creditTermsDays: 45,
      },
      {
        code: 'CUST002',
        name: 'Bharat Forge',
        contactPerson: 'Amit Kulkarni',
        phone: '9922345678',
        email: 'amit.kulkarni@bharatforge.com',
        address: 'Mundhwa Industrial Estate',
        city: 'Pune',
        state: 'Maharashtra',
        gstNumber: '27AABCB0472A1ZK',
        creditTermsDays: 30,
      },
      {
        code: 'CUST003',
        name: 'L&T Engineering',
        contactPerson: 'Suresh Iyer',
        phone: '9444123456',
        email: 'suresh.iyer@lnt.com',
        address: 'L&T Engineering Campus, Manapakkam',
        city: 'Chennai',
        state: 'Tamil Nadu',
        gstNumber: '33AAACL0000A1ZB',
        creditTermsDays: 60,
      },
    ]

    for (const c of customerDefs) {
      const [created] = await db.insert(schema.customers).values({ ...c, isActive: true }).returning()
      customerMap[c.code] = created.id
    }
    log(`  Created ${customerDefs.length} customers.`)
  } else {
    for (const c of existingCustomers) {
      customerMap[c.code] = c.id
    }
    log('  Customers already exist, skipping.')
  }

  // ── 4. Vendors ─────────────────────────────────────────────────────────────
  log('Seeding vendors...')
  const existingVendors = await db.select().from(schema.vendors)
  const vendorMap: Record<string, string> = {}

  if (existingVendors.length === 0) {
    const vendorDefs = [
      {
        code: 'VND001',
        name: 'Steel Authority of India (SAIL)',
        contactPerson: 'Rajiv Nair',
        phone: '9811000001',
        email: 'rajiv.nair@sail.in',
        vendorType: 'MATERIAL' as const,
        rating: 4,
        leadTimeDays: 7,
        paymentTerms: '30 days',
      },
      {
        code: 'VND002',
        name: 'Sandvik Coromant',
        contactPerson: 'Pradeep Joshi',
        phone: '9820000002',
        email: 'pradeep.joshi@sandvik.com',
        vendorType: 'MATERIAL' as const,
        rating: 5,
        leadTimeDays: 5,
        paymentTerms: '15 days',
      },
      {
        code: 'VND003',
        name: 'Accurate Heat Treatment',
        contactPerson: 'Ramesh Gupta',
        phone: '9765000003',
        email: 'ramesh@accurateht.com',
        vendorType: 'SERVICE' as const,
        rating: 4,
        leadTimeDays: 3,
        paymentTerms: 'Advance',
      },
    ]

    for (const v of vendorDefs) {
      const [created] = await db.insert(schema.vendors).values({ ...v, isActive: true }).returning()
      vendorMap[v.code] = created.id
    }
    log(`  Created ${vendorDefs.length} vendors.`)
  } else {
    for (const v of existingVendors) {
      vendorMap[v.code] = v.id
    }
    log('  Vendors already exist, skipping.')
  }

  // ── 5. Materials ───────────────────────────────────────────────────────────
  log('Seeding materials...')
  const existingMaterials = await db.select().from(schema.materials)
  const materialMap: Record<string, string> = {}

  if (existingMaterials.length === 0) {
    const materialDefs = [
      {
        code: 'MAT001',
        name: 'EN8 Steel Rod 50mm dia',
        materialType: 'RAW_MATERIAL' as const,
        unit: 'kg',
        minStockQty: '100',
        reorderQty: '200',
        unitCost: '85.00',
      },
      {
        code: 'MAT002',
        name: 'EN31 Steel Bar 30mm',
        materialType: 'RAW_MATERIAL' as const,
        unit: 'kg',
        minStockQty: '50',
        reorderQty: '100',
        unitCost: '110.00',
      },
      {
        code: 'MAT003',
        name: 'Coolant Oil',
        materialType: 'CONSUMABLE' as const,
        unit: 'liters',
        minStockQty: '20',
        reorderQty: '50',
        unitCost: '180.00',
      },
      {
        code: 'MAT004',
        name: 'Cutting Insert CNMG',
        materialType: 'CONSUMABLE' as const,
        unit: 'pcs',
        minStockQty: '10',
        reorderQty: '30',
        unitCost: '450.00',
      },
    ]

    for (const m of materialDefs) {
      const [created] = await db.insert(schema.materials).values({ ...m, isActive: true }).returning()
      materialMap[m.code] = created.id
    }
    log(`  Created ${materialDefs.length} materials.`)
  } else {
    for (const m of existingMaterials) {
      materialMap[m.code] = m.id
    }
    log('  Materials already exist, skipping.')
  }

  // ── 6. Tools ───────────────────────────────────────────────────────────────
  log('Seeding tools...')
  const existingTools = await db.select().from(schema.tools)
  const toolMap: Record<string, string> = {}

  if (existingTools.length === 0) {
    const toolDefs = [
      {
        code: 'TOOL001',
        name: '50mm Face Mill Cutter',
        toolType: 'MILLING',
        specification: '50mm dia, 5 insert',
        lifeUnit: 'PIECES' as const,
        totalLife: '2000',
        currentLifeRemaining: '2000',
        costPerUnit: '3500.00',
      },
      {
        code: 'TOOL002',
        name: '10mm End Mill',
        toolType: 'MILLING',
        specification: '10mm 4-flute HSS',
        lifeUnit: 'PIECES' as const,
        totalLife: '500',
        currentLifeRemaining: '500',
        costPerUnit: '450.00',
      },
      {
        code: 'TOOL003',
        name: 'CNMG Insert',
        toolType: 'TURNING',
        specification: 'CNMG 120408 Carbide',
        lifeUnit: 'PIECES' as const,
        totalLife: '300',
        currentLifeRemaining: '300',
        costPerUnit: '420.00',
      },
    ]

    for (const t of toolDefs) {
      const [created] = await db.insert(schema.tools).values({ ...t, isActive: true }).returning()
      toolMap[t.code] = created.id
    }
    log(`  Created ${toolDefs.length} tools.`)
  } else {
    for (const t of existingTools) {
      toolMap[t.code] = t.id
    }
    log('  Tools already exist, skipping.')
  }

  // ── 7. Gauges ──────────────────────────────────────────────────────────────
  log('Seeding gauges...')
  const existingGauges = await db.select().from(schema.gauges)

  if (existingGauges.length === 0) {
    const now = new Date()
    const nextCalibration180 = new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000)
    const nextCalibration365 = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000)

    await db.insert(schema.gauges).values([
      {
        code: 'GAU001',
        name: 'Digital Vernier 0-150mm',
        gaugeType: 'VERNIER',
        rangeMin: '0',
        rangeMax: '150',
        leastCount: '0.01',
        storageLocation: 'QC Cabinet A',
        calibrationFrequencyDays: 180,
        lastCalibratedAt: now,
        nextCalibrationDue: nextCalibration180,
        calibrationStatus: 'VALID',
        isActive: true,
      },
      {
        code: 'GAU002',
        name: 'Outside Micrometer 0-25mm',
        gaugeType: 'MICROMETER',
        rangeMin: '0',
        rangeMax: '25',
        leastCount: '0.001',
        storageLocation: 'QC Cabinet A',
        calibrationFrequencyDays: 180,
        lastCalibratedAt: now,
        nextCalibrationDue: nextCalibration180,
        calibrationStatus: 'VALID',
        isActive: true,
      },
      {
        code: 'GAU003',
        name: 'Digital Height Gauge',
        gaugeType: 'HEIGHT_GAUGE',
        rangeMin: '0',
        rangeMax: '600',
        leastCount: '0.001',
        storageLocation: 'QC Lab Shelf',
        calibrationFrequencyDays: 365,
        lastCalibratedAt: now,
        nextCalibrationDue: nextCalibration365,
        calibrationStatus: 'VALID',
        isActive: true,
      },
    ])
    log('  Created 3 gauges.')
  } else {
    log('  Gauges already exist, skipping.')
  }

  // ── 8. Operations ──────────────────────────────────────────────────────────
  log('Seeding operations...')
  const existingOps = await db.select().from(schema.operations)
  const opMap: Record<string, string> = {}

  if (existingOps.length === 0) {
    const opDefs = [
      { code: 'OP001', name: 'Facing', operationType: 'MACHINING' as const },
      { code: 'OP002', name: 'Turning OD', operationType: 'MACHINING' as const },
      { code: 'OP003', name: 'Drilling', operationType: 'MACHINING' as const },
      { code: 'OP004', name: 'VMC Milling', operationType: 'MACHINING' as const },
      { code: 'OP005', name: 'Deburring', operationType: 'DEBURRING' as const },
      { code: 'OP006', name: 'First Piece Inspection', operationType: 'QUALITY_CHECK' as const },
      { code: 'OP007', name: 'Final Inspection', operationType: 'INSPECTION' as const },
      { code: 'OP008', name: 'Heat Treatment', operationType: 'EXTERNAL' as const },
    ]

    for (const op of opDefs) {
      const [created] = await db.insert(schema.operations).values({ ...op, isActive: true }).returning()
      opMap[op.code] = created.id
    }
    log(`  Created ${opDefs.length} operations.`)
  } else {
    for (const op of existingOps) {
      opMap[op.code] = op.id
    }
    log('  Operations already exist, skipping.')
  }

  // ── 9. Items & Routings ────────────────────────────────────────────────────
  log('Seeding items and routings...')
  const existingItems = await db.select().from(schema.items)
  const itemMap: Record<string, string> = {}

  if (existingItems.length === 0) {
    // Item 1: Shaft Assembly Type A
    const [item1] = await db
      .insert(schema.items)
      .values({
        code: 'ITEM001',
        name: 'Shaft Assembly Type A',
        description: 'Precision turned shaft for automotive application',
        category: 'Shaft',
        drawingNo: 'DRG-001',
        materialSpec: 'EN8 Steel',
        unit: 'pcs',
        customerId: customerMap['CUST001'],
        isActive: true,
      })
      .returning()
    itemMap['ITEM001'] = item1.id

    // Item 2: Bracket Component B
    const [item2] = await db
      .insert(schema.items)
      .values({
        code: 'ITEM002',
        name: 'Bracket Component B',
        description: 'Milled bracket with heat treatment',
        category: 'Bracket',
        drawingNo: 'DRG-002',
        materialSpec: 'EN31 Steel',
        unit: 'pcs',
        customerId: customerMap['CUST002'],
        isActive: true,
      })
      .returning()
    itemMap['ITEM002'] = item2.id

    log('  Created 2 items.')

    // BOM for Item 1
    if (materialMap['MAT001']) {
      await db.insert(schema.itemBom).values({
        itemId: item1.id,
        materialId: materialMap['MAT001'],
        quantityPerPiece: '1.200',
        unit: 'kg',
        notes: 'EN8 steel rod, includes 20% scrap allowance',
      })
    }
    // BOM for Item 2
    if (materialMap['MAT002']) {
      await db.insert(schema.itemBom).values({
        itemId: item2.id,
        materialId: materialMap['MAT002'],
        quantityPerPiece: '0.800',
        unit: 'kg',
        notes: 'EN31 bar stock',
      })
    }

    // Routing for Item 1 ──────────────────────────────────────────────────────
    if (opMap['OP001'] && machineMap['LAT-001']) {
      const [routing1] = await db
        .insert(schema.itemRoutings)
        .values({ itemId: item1.id, revision: 1, isActive: true })
        .returning()

      const routingOps1 = [
        {
          routingId: routing1.id,
          sequence: 10,
          operationId: opMap['OP001'],
          machineType: 'LATHE',
          setupTimeMin: '5',
          cycleTimeMin: '3',
          isExternal: false,
          notes: 'Face both ends',
        },
        {
          routingId: routing1.id,
          sequence: 20,
          operationId: opMap['OP002'],
          machineType: 'LATHE',
          setupTimeMin: '10',
          cycleTimeMin: '8',
          isExternal: false,
          notes: 'Turn OD to drawing dimensions',
        },
        {
          routingId: routing1.id,
          sequence: 30,
          operationId: opMap['OP004'],
          machineType: 'VMC',
          setupTimeMin: '15',
          cycleTimeMin: '12',
          isExternal: false,
          notes: 'Mill keyway and flat',
        },
        {
          routingId: routing1.id,
          sequence: 40,
          operationId: opMap['OP005'],
          machineType: null,
          setupTimeMin: '0',
          cycleTimeMin: '2',
          isExternal: false,
          notes: 'Deburr all sharp edges',
        },
        {
          routingId: routing1.id,
          sequence: 50,
          operationId: opMap['OP007'],
          machineType: 'INSPECTION',
          setupTimeMin: '0',
          cycleTimeMin: '5',
          isExternal: false,
          notes: 'Final CMM inspection per drawing',
        },
      ]

      await db.insert(schema.routingOperations).values(routingOps1)
      log('  Created routing for ITEM001 (5 operations).')
    }

    // Routing for Item 2 ──────────────────────────────────────────────────────
    if (opMap['OP001'] && opMap['OP003']) {
      const [routing2] = await db
        .insert(schema.itemRoutings)
        .values({ itemId: item2.id, revision: 1, isActive: true })
        .returning()

      const routingOps2 = [
        {
          routingId: routing2.id,
          sequence: 10,
          operationId: opMap['OP001'],
          machineType: 'LATHE',
          setupTimeMin: '5',
          cycleTimeMin: '3',
          isExternal: false,
          notes: 'Face datum surface',
        },
        {
          routingId: routing2.id,
          sequence: 20,
          operationId: opMap['OP003'],
          machineType: 'DRILLING',
          setupTimeMin: '8',
          cycleTimeMin: '6',
          isExternal: false,
          notes: 'Drill and tap all holes per drawing',
        },
        {
          routingId: routing2.id,
          sequence: 30,
          operationId: opMap['OP008'],
          machineType: null,
          setupTimeMin: '0',
          cycleTimeMin: '0',
          isExternal: true,
          vendorId: vendorMap['VND003'],
          notes: 'Case hardening 58-62 HRC, send to Accurate Heat Treatment',
        },
        {
          routingId: routing2.id,
          sequence: 40,
          operationId: opMap['OP007'],
          machineType: 'INSPECTION',
          setupTimeMin: '0',
          cycleTimeMin: '5',
          isExternal: false,
          notes: 'Hardness check + dimensional inspection',
        },
      ]

      await db.insert(schema.routingOperations).values(routingOps2)
      log('  Created routing for ITEM002 (4 operations).')
    }
  } else {
    for (const item of existingItems) {
      itemMap[item.code] = item.id
    }
    log('  Items already exist, skipping.')
  }

  // ── 10. Employees ──────────────────────────────────────────────────────────
  log('Seeding employees...')
  const existingEmployees = await db.select().from(schema.employees)
  const employeeMap: Record<string, string> = {}

  if (existingEmployees.length === 0) {
    const employeeDefs = [
      {
        code: 'EMP001',
        name: 'Rajesh Kumar',
        department: 'Production',
        designation: 'Machine Operator',
        shiftId: shiftMorningId,
        phone: '9876543001',
        dateOfJoining: new Date('2020-04-01'),
      },
      {
        code: 'EMP002',
        name: 'Suresh Patel',
        department: 'Production',
        designation: 'Machine Operator',
        shiftId: shiftAfternoonId,
        phone: '9876543002',
        dateOfJoining: new Date('2021-06-15'),
      },
      {
        code: 'EMP003',
        name: 'Mohan Singh',
        department: 'Quality',
        designation: 'Quality Inspector',
        shiftId: shiftMorningId,
        phone: '9876543003',
        dateOfJoining: new Date('2019-01-10'),
      },
      {
        code: 'EMP004',
        name: 'Priya Sharma',
        department: 'Stores',
        designation: 'Store Keeper',
        shiftId: shiftMorningId,
        phone: '9876543004',
        dateOfJoining: new Date('2022-02-01'),
      },
    ]

    for (const emp of employeeDefs) {
      const [created] = await db.insert(schema.employees).values({ ...emp, isActive: true }).returning()
      employeeMap[emp.code] = created.id
    }
    log(`  Created ${employeeDefs.length} employees.`)
  } else {
    for (const emp of existingEmployees) {
      employeeMap[emp.code] = emp.id
    }
    log('  Employees already exist, skipping.')
  }

  // ── 11. Users ──────────────────────────────────────────────────────────────
  log('Seeding users...')
  const existingUsers = await db.select().from(schema.users)

  if (existingUsers.length === 0) {
    const userDefs = [
      { email: 'admin@cnc.local', password: 'Admin@123', role: 'ADMIN' as const, employeeCode: null },
      { email: 'manager@cnc.local', password: 'Manager@123', role: 'MANAGER' as const, employeeCode: null },
      { email: 'operator1@cnc.local', password: 'Op@123', role: 'OPERATOR' as const, employeeCode: 'EMP001' },
      { email: 'operator2@cnc.local', password: 'Op@123', role: 'OPERATOR' as const, employeeCode: 'EMP002' },
      { email: 'quality@cnc.local', password: 'Quality@123', role: 'QUALITY' as const, employeeCode: 'EMP003' },
      { email: 'store@cnc.local', password: 'Store@123', role: 'STORE_KEEPER' as const, employeeCode: 'EMP004' },
    ]

    for (const u of userDefs) {
      const passwordHash = await hashPassword(u.password)
      const employeeId = u.employeeCode ? employeeMap[u.employeeCode] : undefined
      const [createdUser] = await db
        .insert(schema.users)
        .values({ email: u.email, passwordHash, role: u.role, employeeId, isActive: true })
        .returning()

      // Link user ID back to employee record
      if (employeeId) {
        await db
          .update(schema.employees)
          .set({ userId: createdUser.id })
          .where(eq(schema.employees.id, employeeId))
      }
    }
    log(`  Created ${userDefs.length} users.`)
  } else {
    log('  Users already exist, skipping.')
  }

  // ── 12. Employee Certifications ────────────────────────────────────────────
  log('Seeding employee certifications...')
  const existingCerts = await db.select().from(schema.employeeCertifications)

  if (existingCerts.length === 0 && employeeMap['EMP001'] && machineMap['VMC-001']) {
    const now = new Date()
    const expiry = new Date(now.getTime() + 2 * 365 * 24 * 60 * 60 * 1000)

    await db.insert(schema.employeeCertifications).values([
      {
        employeeId: employeeMap['EMP001'],
        machineId: machineMap['VMC-001'],
        certifiedAt: now,
        expiryDate: expiry,
        notes: 'VMC operation certified',
      },
      {
        employeeId: employeeMap['EMP001'],
        machineId: machineMap['LAT-001'],
        certifiedAt: now,
        expiryDate: expiry,
        notes: 'CNC Lathe operation certified',
      },
      {
        employeeId: employeeMap['EMP002'],
        machineId: machineMap['VMC-002'],
        certifiedAt: now,
        expiryDate: expiry,
        notes: 'VMC-002 operation certified',
      },
    ])
    log('  Created 3 employee certifications.')
  } else {
    log('  Employee certifications already exist or employees/machines missing, skipping.')
  }

  // ── 13. Reject Reasons ─────────────────────────────────────────────────────
  log('Seeding reject reasons...')
  const existingRejects = await db.select().from(schema.rejectReasons)

  if (existingRejects.length === 0) {
    await db.insert(schema.rejectReasons).values([
      { code: 'REJ001', description: 'Oversize', category: 'DIMENSION', isActive: true },
      { code: 'REJ002', description: 'Undersize', category: 'DIMENSION', isActive: true },
      { code: 'REJ003', description: 'Surface Finish Not OK', category: 'MACHINING', isActive: true },
      { code: 'REJ004', description: 'Wrong Material', category: 'MATERIAL', isActive: true },
      { code: 'REJ005', description: 'Tool Mark', category: 'TOOL_WEAR', isActive: true },
      { code: 'REJ006', description: 'Setup Error', category: 'SETUP', isActive: true },
    ])
    log('  Created 6 reject reasons.')
  } else {
    log('  Reject reasons already exist, skipping.')
  }

  // ── 14. System Configs ─────────────────────────────────────────────────────
  log('Seeding system configs...')
  const existingConfigs = await db.select().from(schema.systemConfigs)

  if (existingConfigs.length === 0) {
    await db.insert(schema.systemConfigs).values([
      { configKey: 'COMPANY_NAME', configValue: 'Precision CNC Works Pvt Ltd', category: 'COMPANY' },
      { configKey: 'COMPANY_GST', configValue: '24ABCDE1234F1Z5', category: 'COMPANY' },
      { configKey: 'COMPANY_ADDRESS', configValue: 'Plot No. 12, GIDC Industrial Estate, Rajkot, Gujarat - 360003', category: 'COMPANY' },
      { configKey: 'MACHINE_HOUR_RATE_VMC', configValue: '450', category: 'COSTING' },
      { configKey: 'MACHINE_HOUR_RATE_VTL', configValue: '400', category: 'COSTING' },
      { configKey: 'MACHINE_HOUR_RATE_LATHE', configValue: '250', category: 'COSTING' },
      { configKey: 'MACHINE_HOUR_RATE_DRILLING', configValue: '150', category: 'COSTING' },
      { configKey: 'MACHINE_HOUR_RATE_GRINDING', configValue: '300', category: 'COSTING' },
      { configKey: 'MACHINE_HOUR_RATE_INSPECTION', configValue: '200', category: 'COSTING' },
      { configKey: 'LABOR_RATE_PER_HOUR', configValue: '80', category: 'COSTING' },
      { configKey: 'OVERHEAD_PERCENTAGE', configValue: '20', category: 'COSTING' },
      { configKey: 'DEFAULT_GST_RATE', configValue: '18', category: 'TAX' },
      { configKey: 'ALERT_LOW_TOOL_LIFE_PCT', configValue: '20', category: 'ALERTS' },
      { configKey: 'ALERT_LOW_STOCK_PCT', configValue: '110', category: 'ALERTS' },
    ])
    log('  Created 14 system configs.')
  } else {
    log('  System configs already exist, skipping.')
  }

  // ── 15. Number Sequences ───────────────────────────────────────────────────
  log('Seeding number sequences...')
  const existingSeqs = await db.select().from(schema.numberSequences)

  if (existingSeqs.length === 0) {
    await db.insert(schema.numberSequences).values([
      { entityType: 'WO', prefix: 'WO', lastNumber: 0, padLength: 5 },
      { entityType: 'JC', prefix: 'JC', lastNumber: 0, padLength: 6 },
      { entityType: 'RFQ', prefix: 'RFQ', lastNumber: 0, padLength: 4 },
      { entityType: 'QUOT', prefix: 'Q', lastNumber: 0, padLength: 4 },
      { entityType: 'SO', prefix: 'SO', lastNumber: 0, padLength: 5 },
      { entityType: 'PO', prefix: 'PO', lastNumber: 0, padLength: 5 },
      { entityType: 'GRN', prefix: 'GRN', lastNumber: 0, padLength: 5 },
      { entityType: 'INV', prefix: 'INV', lastNumber: 0, padLength: 5 },
      { entityType: 'NCR', prefix: 'NCR', lastNumber: 0, padLength: 4 },
      { entityType: 'CAPA', prefix: 'CAPA', lastNumber: 0, padLength: 4 },
      { entityType: 'DN', prefix: 'DN', lastNumber: 0, padLength: 5 },
      { entityType: 'INC', prefix: 'INC', lastNumber: 0, padLength: 4 },
      { entityType: 'MI', prefix: 'MI', lastNumber: 0, padLength: 5 },
      { entityType: 'TKT', prefix: 'TKT', lastNumber: 0, padLength: 5 },
    ])
    log('  Created 14 number sequences.')
  } else {
    log('  Number sequences already exist, skipping.')
  }

  // ── Done ───────────────────────────────────────────────────────────────────
  log('')
  log('Seed completed successfully!')
  log('')
  log('Default login credentials:')
  log('  admin@cnc.local      / Admin@123    (ADMIN)')
  log('  manager@cnc.local    / Manager@123  (MANAGER)')
  log('  operator1@cnc.local  / Op@123       (OPERATOR)')
  log('  operator2@cnc.local  / Op@123       (OPERATOR)')
  log('  quality@cnc.local    / Quality@123  (QUALITY)')
  log('  store@cnc.local      / Store@123    (STORE_KEEPER)')
}

// ─── Entry Point ──────────────────────────────────────────────────────────────
seed()
  .then(() => {
    process.exit(0)
  })
  .catch((err) => {
    console.error('[seed] ERROR:', err)
    process.exit(1)
  })
