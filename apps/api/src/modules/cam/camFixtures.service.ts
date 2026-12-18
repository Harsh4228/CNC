import { and, asc, eq, ilike, or, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { camFixtures } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { writeAudit } from '@/services/auditLog'
import { presetById, type FixtureKind } from './reference'

const like = (v: string) => `%${v.replace(/[\\%_]/g, '\\$&')}%`
const SIZES = ['outerDiaMm', 'lengthMm', 'boreMm', 'jawHeightMm', 'jawWidthMm', 'openingMm', 'bodyHeightMm', 'gaugeLengthMm', 'flangeDiaMm'] as const
const s = (v: number | null | undefined) => (v === null || v === undefined ? null : String(v))

export async function listFixtures(q: { search?: string; kind?: string; includeInactive?: boolean }) {
  const where = [
    q.includeInactive ? undefined : eq(camFixtures.isActive, true),
    q.kind ? eq(camFixtures.kind, q.kind as FixtureKind) : undefined,
    q.search ? or(ilike(camFixtures.name, like(q.search)), ilike(camFixtures.maker, like(q.search))) : undefined,
  ].filter(Boolean) as never[]
  return db.select().from(camFixtures).where(and(...where)).orderBy(asc(camFixtures.kind), asc(camFixtures.name)).limit(500)
}

const sizeValues = (b: Record<string, unknown>) => {
  const out: Record<string, unknown> = {}
  for (const k of SIZES) if (k in b) out[k] = s(b[k] as number | null)
  for (const k of ['maxRpm', 'taper', 'notes', 'maker', 'isActive'] as const) if (k in b) out[k] = b[k]
  return out
}

async function assertNameFree(name: string, exceptId?: string) {
  const [dup] = await db.select({ id: camFixtures.id }).from(camFixtures).where(sql`lower(${camFixtures.name}) = lower(${name})`)
  if (dup && dup.id !== exceptId) throw new AppError('A fixture with this name already exists. Use another name.', 409)
}

export async function createFixture(body: Record<string, unknown>, userId: string) {
  let values: Record<string, unknown>
  let name: string
  if (typeof body.fromReference === 'string') {
    const preset = presetById(body.fromReference)
    if (!preset) throw new AppError('That reference entry was not found. Reload the list.', 404)
    name = typeof body.name === 'string' && body.name ? body.name : `${preset.maker} ${preset.model}`.slice(0, 150)
    const notes = [preset.note, `Source: ${preset.source}, confidence ${preset.confidence}.`].filter(Boolean).join(' ')
    values = { kind: preset.kind, maker: preset.maker, referenceId: preset.id, source: preset.source, confidence: preset.confidence, maxRpm: preset.maxRpm, taper: preset.taper, notes,
      ...Object.fromEntries(SIZES.map(k => [k, s(preset[k])])) }
  } else {
    name = String(body.name)
    values = { kind: body.kind, source: body.measured === true ? 'measured' : 'typed', ...sizeValues(body) }
  }
  await assertNameFree(name)
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(camFixtures).values({ name, ...values } as never).returning()
    await writeAudit(tx, { userId, action: 'CREATE', entityType: 'cam_fixture', entityId: row.id, newValues: { name, kind: row.kind, referenceId: row.referenceId } })
    return row
  })
}

export async function updateFixture(id: string, body: Record<string, unknown>, userId: string) {
  const [before] = await db.select().from(camFixtures).where(eq(camFixtures.id, id))
  if (!before) throw new AppError('That fixture was not found. Reload the list.', 404)
  if (typeof body.name === 'string' && body.name.toLowerCase() !== before.name.toLowerCase()) await assertNameFree(body.name, id)
  const set: Record<string, unknown> = { ...sizeValues(body), updatedAt: new Date() }
  if (typeof body.name === 'string') set.name = body.name
  if (body.kind) set.kind = body.kind
  // Numbers the user changed are no longer the published ones
  if (SIZES.some(k => k in body) && before.source !== 'typed' && before.source !== 'measured') { set.source = 'edited'; set.confidence = null }
  return db.transaction(async (tx) => {
    const [row] = await tx.update(camFixtures).set(set as never).where(eq(camFixtures.id, id)).returning()
    await writeAudit(tx, { userId, action: body.isActive === false ? 'DEACTIVATE' : 'UPDATE', entityType: 'cam_fixture', entityId: id, oldValues: before as never, newValues: row as never })
    return row
  })
}
