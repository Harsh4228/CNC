/**
 * Local / test only: give one company FULL access — every module, no feature switched off, no limits on users,
 * machines or storage, no end date, status ACTIVE. Its Admin role then holds every permission (ADMIN holds all
 * permissions of the company's modules). Refuses to run unless the platform database is on this computer.
 *
 * Run with:  cd apps/api && bun run src/db/seedFullAccess.ts <company code>        e.g. beta
 */
import { eq } from 'drizzle-orm'
import { platformDb, platformClient } from '../platform/db'
import { tenants } from '../platform/schema'
import { MODULES } from '../platform/modules'
import { forgetTenant } from '../platform/registry'

const slug = (process.argv[2] ?? '').trim().toLowerCase()
if (!slug) { console.error('Usage: bun run src/db/seedFullAccess.ts <company code>'); process.exit(1) }

const host = new URL(process.env.DATABASE_URL ?? '').hostname
if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
  console.error(`Refusing: DATABASE_URL points to ${host}, not this computer. Full access is for local test companies only.`)
  process.exit(1)
}

try {
  const [before] = await platformDb.select().from(tenants).where(eq(tenants.slug, slug)).limit(1)
  if (!before) throw new Error(`No company with code "${slug}" — see: bun run platform list`)

  const modules = MODULES.map(m => m.key)
  await platformDb.update(tenants).set({
    plan: 'OWNER', status: 'ACTIVE', statusReason: null,
    modules, disabledFeatures: [],
    maxUsers: null, maxMachines: null, storageLimitGb: null, accessEndsAt: null,
    updatedAt: new Date(),
  }).where(eq(tenants.id, before.id))
  forgetTenant(slug)

  const added = modules.filter(m => !before.modules.includes(m))
  console.log(`✔ ${before.name} (${slug}): full access — ${modules.length} modules, no features off, no limits, no end date.`)
  if (added.length) console.log(`  Modules switched on: ${added.join(', ')}`)
  if (before.disabledFeatures.length) console.log(`  Features switched back on: ${before.disabledFeatures.join(', ')}`)
  console.log('  Sign out and in again (the sign-in holds the old list).')
} catch (e) {
  console.error(e instanceof Error ? e.message : e)
  process.exitCode = 1
} finally {
  await platformClient.end({ timeout: 5 })
}
