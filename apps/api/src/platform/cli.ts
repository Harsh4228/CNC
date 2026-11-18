// Platform commands (run in apps/api):
//
//   bun run platform setup                        first install: create + migrate the platform database, say what's next
//   bun run platform migrate                      platform + every company database
//   bun run platform list                         companies and their status
//   bun run platform admin <email> "<name>"       add a super admin (password printed once; or PLATFORM_ADMIN_PASSWORD)
//   bun run platform adopt <code> <database> "<company name>" <contact e-mail>
//                                                 register an EXISTING company database (the single-company
//                                                 install) as an active company with every module; its old
//                                                 files stay directly in UPLOAD_DIR
//   bun run platform admin-mfa-reset <email>     super admin lost their phone: two-step sign-in off
//   bun run platform admin-password-reset <email>  super admin locked out: new password printed once
//   bun run platform admins                      super admin e-mails
//   bun run platform run <code> <script.ts>       run a script (seed, demo data…) against that company's database
//   bun run platform recalc-storage              recount every company's upload folder and update storageUsedBytes
import crypto from 'crypto'
import { spawnSync } from 'child_process'
import * as fs from 'fs/promises'
import { eq, sql } from 'drizzle-orm'
import { platformDb, closeAllPools, databaseUrl, maintenanceConnection } from './db'
import { tenants, platformAdmins, platformAudit } from './schema'
import { MODULES } from './modules'
import { SLUG_RE, normalizeSlug, activeTenants } from './registry'
import { runInTenant } from './context'
import { migratePlatform, migrateAllTenants, migrateTenant } from './migrate'
import { hashPassword } from '@/utils/password'
import { resetAdminMfa } from './adminMfa'
import { env } from '@/config/env'
import { tenantUploadDir } from './uploads'

const [cmd, ...args] = process.argv.slice(2)

const fail = (msg: string): never => {
  console.error(`✘ ${msg}`)
  process.exit(1)
}

const main = async () => {
  switch (cmd) {
    case 'setup': {
      const name = decodeURIComponent(new URL(env.DATABASE_URL).pathname.replace(/^\//, ''))
      const sql = await maintenanceConnection()
      try {
        const [exists] = await sql`select 1 from pg_database where datname = ${name}`
        if (!exists) {
          await sql.unsafe(`CREATE DATABASE "${name.replace(/"/g, '')}"`)
          console.log(`✔ Created the platform database "${name}"`)
        }
      } finally { await sql.end({ timeout: 5 }) }
      await migratePlatform()
      const { total, failed } = await migrateAllTenants()
      console.log(`✔ Platform database ready; ${total} company database(s) migrated${failed.length ? ` — FAILED: ${failed.join(', ')}` : ''}`)
      const admins = await platformDb.select({ id: platformAdmins.id }).from(platformAdmins).limit(1)
      if (!admins.length) console.log('  Next: add yourself as super admin →  bun run platform admin you@example.com "Your Name"')
      const companies = await platformDb.select({ id: tenants.id }).from(tenants).limit(1)
      if (!companies.length) {
        console.log('  No companies yet. Either sign one up at /signup and approve it in /platform, or register an')
        console.log('  existing single-company database →  bun run platform adopt <code> <database> "<name>" <email>')
      }
      return
    }
    case 'migrate': {
      await migratePlatform()
      const { total, failed } = await migrateAllTenants()
      console.log(`✔ platform + ${total} company database(s) migrated${failed.length ? ` — FAILED: ${failed.join(', ')}` : ''}`)
      if (failed.length) process.exitCode = 1
      return
    }
    case 'list': {
      const rows = await platformDb.select().from(tenants).orderBy(tenants.slug)
      if (!rows.length) console.log('No companies yet.')
      for (const t of rows) console.log(`${t.slug.padEnd(24)} ${t.status.padEnd(12)} ${t.dbName ?? '-'}  ${t.name}`)
      return
    }
    case 'admin': {
      const [rawEmail, name] = args
      const email = rawEmail?.trim().toLowerCase()
      if (!email?.includes('@') || !name) fail('Usage: bun run platform admin <email> "<name>"')
      await migratePlatform()
      const [exists] = await platformDb.select({ id: platformAdmins.id }).from(platformAdmins).where(eq(platformAdmins.email, email!)).limit(1)
      if (exists) fail(`${email} is already a super admin`)
      const password = process.env.PLATFORM_ADMIN_PASSWORD || `${crypto.randomBytes(9).toString('base64url')}7a`
      await platformDb.insert(platformAdmins).values({ email: email!, name: name!, passwordHash: await hashPassword(password) })
      await platformDb.insert(platformAudit).values({ action: 'ADMIN_CREATED', details: { email, via: 'cli' } })
      console.log(`✔ Super admin ${email} added.`)
      if (!process.env.PLATFORM_ADMIN_PASSWORD) console.log(`  Password (shown once — change it after signing in): ${password}`)
      return
    }
    case 'adopt': {
      const [rawCode, dbName, name, email] = args
      const slug = normalizeSlug(rawCode)
      if (!SLUG_RE.test(slug) || !dbName || !name || !email?.includes('@')) {
        fail('Usage: bun run platform adopt <code> <database> "<company name>" <contact e-mail>')
      }
      await migratePlatform()
      const [taken] = await platformDb.select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, slug)).limit(1)
      if (taken) fail(`Company code ${slug} is already used`)
      // Brings the database up to date first: a failure leaves nothing registered
      await migrateTenant(dbName)
      const [legacy] = await platformDb.select({ id: tenants.id }).from(tenants).where(eq(tenants.legacyRootUploads, true)).limit(1)
      const [t] = await platformDb.insert(tenants).values({
        slug, name, status: 'ACTIVE', contactName: name, contactEmail: email.toLowerCase(),
        plan: 'OWNER', modules: MODULES.map(m => m.key), dbName,
        // Only one company can own the files that sit directly in UPLOAD_DIR
        legacyRootUploads: !legacy, approvedAt: new Date(),
      }).returning()
      await platformDb.insert(platformAudit).values({ action: 'TENANT_ADOPTED', tenantId: t.id, details: { slug, dbName, via: 'cli' } })
      console.log(`✔ ${name} registered as company "${slug}" on database ${dbName} (all modules, no limits).`)
      console.log('  Its users now sign in with this company code; existing passwords keep working.')
      return
    }
    case 'admin-mfa-reset': {
      // A super admin lost their phone and no other super admin can reset it in the panel
      const email = args[0]?.trim().toLowerCase()
      if (!email) fail('Usage: bun run platform admin-mfa-reset <email>')
      const [a] = await platformDb.select({ id: platformAdmins.id }).from(platformAdmins).where(eq(platformAdmins.email, email!)).limit(1)
      if (!a) fail(`No super admin ${email}`)
      await resetAdminMfa(a!.id, null, null)
      console.log(`✔ Two-step sign-in of ${email} switched off — they sign in with the password and set it up again.`)
      return
    }
    case 'admin-password-reset': {
      // A super admin is locked out and no e-mail arrives: new password printed once, every browser signed out
      const email = args[0]?.trim().toLowerCase()
      if (!email) fail('Usage: bun run platform admin-password-reset <email>')
      const [a] = await platformDb.select({ id: platformAdmins.id }).from(platformAdmins).where(eq(platformAdmins.email, email!)).limit(1)
      if (!a) fail(`No super admin ${email} — see the e-mails with: bun run platform admins`)
      const password = `${crypto.randomBytes(9).toString('base64url')}7a`
      await platformDb.update(platformAdmins)
        .set({ passwordHash: await hashPassword(password), tokenVersion: sql`${platformAdmins.tokenVersion} + 1`, isActive: true })
        .where(eq(platformAdmins.id, a!.id))
      await platformDb.insert(platformAudit).values({ action: 'ADMIN_PASSWORD_RESET_BY_CLI', adminId: a!.id })
      console.log(`✔ New password for ${email} (shown once — change it after signing in): ${password}`)
      return
    }
    case 'admins': {
      const rows = await platformDb.select({ email: platformAdmins.email, name: platformAdmins.name, isActive: platformAdmins.isActive }).from(platformAdmins)
      for (const r of rows) console.log(`${r.email.padEnd(40)} ${r.isActive ? 'active' : 'DISABLED'}  ${r.name}`)
      return
    }
    case 'run': {
      const [rawCode, script] = args
      const slug = normalizeSlug(rawCode)
      if (!slug || !script) fail('Usage: bun run platform run <code> <script.ts>')
      const [t] = await platformDb.select().from(tenants).where(eq(tenants.slug, slug)).limit(1)
      if (!t?.dbName) fail(`Company ${slug} has no database`)
      await closeAllPools()
      const r = spawnSync(process.execPath, ['run', script!], {
        stdio: 'inherit',
        env: { ...process.env, DATABASE_URL: databaseUrl(t!.dbName!), DB_POOL_MAX: '3' },
      })
      process.exit(r.status ?? 1)
    }
    case 'recalc-storage': {
      /** Recursively sum file sizes under a directory. */
      const sumDir = async (dir: string): Promise<number> => {
        let total = 0
        let entries: string[]
        try { entries = await fs.readdir(dir) } catch { return 0 }
        for (const entry of entries) {
          const full = `${dir}/${entry}`
          try {
            const stat = await fs.stat(full)
            if (stat.isDirectory()) {
              total += await sumDir(full)
            } else {
              total += stat.size
            }
          } catch { /* skip inaccessible entry */ }
        }
        return total
      }

      const tenantList = await activeTenants()
      for (const tenant of tenantList) {
        await runInTenant(tenant, async () => {
          const dir = tenantUploadDir()
          const totalBytes = await sumDir(dir)
          await platformDb.update(tenants).set({ storageUsedBytes: totalBytes }).where(eq(tenants.id, tenant.id))
          const usedGb = (totalBytes / (1024 * 1024 * 1024)).toFixed(3)
          console.log(`Tenant ${tenant.slug}: ${usedGb} GB`)
        })
      }
      console.log(`✔ Storage recalculated for ${tenantList.length} tenant(s).`)
      return
    }
    // eslint-disable-next-line no-fallthrough
    default:
      fail('Commands: setup | migrate | list | admin <email> "<name>" | admin-mfa-reset <email> | admin-password-reset <email> | admins | adopt <code> <database> "<name>" <email> | run <code> <script.ts> | recalc-storage')
  }
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1 })
  .finally(() => closeAllPools().catch(() => { /* closed */ }))
