/**
 * One-shot local setup / health check:  bun run setup   (from the repo root)
 *
 *   1. Connects to Postgres with DATABASE_URL (apps/api/.env); creates the database if it is missing
 *   2. Brings the schema up to date:
 *        - empty database            → runs every migration in ./drizzle
 *        - migrated database         → runs the pending migrations
 *        - database made by db:push  → applies the (idempotent) pending SQL and records the
 *                                      migrations as applied, so `bun db:migrate` works from now on
 *   3. Seeds demo data when the database has no users (logins in SETUP.md)
 *   4. Checks the Claude key with a free model lookup
 *
 * Safe to run repeatedly.
 */
import postgres from 'postgres'
import { withSsl } from '../config/dbSsl'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import Anthropic from '@anthropic-ai/sdk'
import * as fs from 'fs'
import * as path from 'path'
import { spawnSync } from 'child_process'
import { fileURLToPath } from 'url'

const HERE = path.dirname(fileURLToPath(import.meta.url))

const MIGRATIONS = path.resolve(HERE, '../../drizzle')
const ok = (m: string) => console.log(`  \x1b[32m✔\x1b[0m ${m}`)
const warn = (m: string) => console.log(`  \x1b[33m!\x1b[0m ${m}`)
const fail = (m: string) => console.log(`  \x1b[31m✘\x1b[0m ${m}`)

async function database(): Promise<boolean> {
  console.log('\nDatabase')
  const url = process.env.DATABASE_URL
  if (!url) { fail('DATABASE_URL missing in apps/api/.env'); return false }
  const dbName = new URL(url).pathname.slice(1)

  // Hosted databases (Aiven) need longer to connect and their own CA certificate (DATABASE_CA_CERT)
  let opts: Record<string, unknown>
  try { opts = withSsl({ connect_timeout: 20, onnotice: () => {}, max: 1 }) } catch (e: any) { fail(e.message); return false }

  let sql = postgres(url, opts)
  try {
    await sql`select 1`
  } catch (e: any) {
    await sql.end()
    if (e.code === '28P01') { fail('Postgres rejected the user/password in DATABASE_URL (apps/api/.env). Put your real Postgres password there.'); return false }
    if (e.code === 'ECONNREFUSED') { fail('Postgres is not running on the host/port in DATABASE_URL.'); return false }
    if (e.code === 'ENOTFOUND') { fail('The database host in DATABASE_URL does not exist (yet) — check the service is running and the host is copied exactly.'); return false }
    if (/SELF_SIGNED_CERT|UNABLE_TO_VERIFY|CERT_/i.test(`${e.code ?? ''} ${e.message ?? ''}`)) {
      fail('The database server uses its own SSL certificate authority — set DATABASE_CA_CERT to its CA file (Aiven: service Overview → CA certificate).')
      return false
    }
    if (e.code !== '3D000') { fail(`Cannot connect: ${e.message}`); return false }
    // Database does not exist yet → create it via the maintenance database
    const admin = postgres(url.replace(/\/[^/?]+(\?|$)/, '/postgres$1'), opts)
    await admin.unsafe(`CREATE DATABASE "${dbName.replace(/"/g, '')}"`)
    await admin.end()
    ok(`Created database "${dbName}"`)
    sql = postgres(url, opts)
  }
  ok(`Connected to "${dbName}"`)

  try {
    const [{ n: tables }] = await sql`select count(*)::int n from information_schema.tables where table_schema = 'public'`
    const [{ exists: tracked }] = await sql`select to_regclass('drizzle.__drizzle_migrations') is not null as exists`
    const files = readMigrationFiles({ migrationsFolder: MIGRATIONS })

    if (tables > 0 && !tracked) {
      // Schema was created with db:push — only the latest migration's changes can be missing, and they are idempotent
      warn(`Schema was created with db:push (${tables} tables) — applying the drawing / AI-flow changes`)
      const last = files[files.length - 1]
      for (const stmt of last.sql) if (stmt.trim()) await sql.unsafe(stmt)
      await sql`create schema if not exists drizzle`
      await sql`create table if not exists drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)`
      for (const f of files) await sql`insert into drizzle.__drizzle_migrations (hash, created_at) values (${f.hash}, ${f.folderMillis})`
      ok(`Schema updated; ${files.length} migrations recorded as applied`)
    } else {
      await migrate(drizzle(sql), { migrationsFolder: MIGRATIONS })
      ok(tables === 0 ? `Created schema (${files.length} migrations)` : 'Schema up to date (pending migrations applied)')
    }

    const [{ n: flow }] = await sql`select count(*)::int n from information_schema.tables where table_name in ('drawing_extractions', 'drawing_dimensions')`
    const [{ n: cols }] = await sql`select count(*)::int n from information_schema.columns where table_name = 'drawing_dimensions' and column_name in ('source', 'feature_description')`
    if (flow === 2 && cols === 2) ok('Drawing extraction tables ready')
    else { fail('Drawing extraction tables are incomplete'); return false }

    const [{ n: users }] = await sql`select count(*)::int n from users`
    if (users === 0) {
      console.log('    Seeding demo data…')
      const proc = spawnSync(process.execPath, ['run', 'src/db/seed.ts'], { cwd: path.resolve(HERE, '../..'), stdio: 'inherit' })
      if (proc.status !== 0) { fail('Seeding failed (see output above)'); return false }
      ok('Demo data seeded — log in with the Admin username printed above / Admin@123')
    } else {
      ok(`${users} users already present (seed skipped)`)
    }
    return true
  } catch (e: any) {
    fail(`Schema setup failed: ${e.message}`)
    return false
  } finally {
    await sql.end()
  }
}

async function azure(): Promise<boolean> {
  console.log('\nAI (TEMPORARY Azure test provider — set AI_PROVIDER=anthropic to use Claude)')
  const { AZURE_AI_RESOURCE: resource, AZURE_AI_KEY: key } = process.env
  const deployment = process.env.AZURE_AI_DEPLOYMENT || 'gpt-4o'
  if (!resource || !key) { fail('AZURE_AI_RESOURCE / AZURE_AI_KEY missing in apps/api/.env'); return false }
  const res = await fetch(`https://${resource}.services.ai.azure.com/models/chat/completions?api-version=2025-04-01-preview`, {
    method: 'POST',
    headers: { 'api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify({ model: deployment, max_tokens: 1, messages: [{ role: 'user', content: 'ok' }] }),
  }).catch(() => null)
  if (!res) { fail('Azure AI endpoint unreachable'); return false }
  if (res.ok) { ok(`Azure key works — deployment "${deployment}" answers`); return true }
  const body: any = await res.json().catch(() => ({}))
  fail(`Azure AI returned ${res.status}: ${String(body?.error?.message ?? '').slice(0, 120)}`)
  return false
}

async function claude(): Promise<boolean> {
  console.log('\nClaude AI')
  const key = process.env.ANTHROPIC_API_KEY?.trim()
  const model = process.env.ANTHROPIC_MODEL || 'claude-opus-5'
  if (!key || key.startsWith('your-')) { fail('ANTHROPIC_API_KEY is not set in apps/api/.env'); return false }
  if (key.startsWith('apikey_')) {
    fail('ANTHROPIC_API_KEY holds the key ID ("apikey_…"), not the secret. Use the secret key that starts with "sk-ant-" (shown once when the key is created).')
    return false
  }
  try {
    const client = new Anthropic({ apiKey: key, maxRetries: 1 })
    await client.models.retrieve(model)
    ok(`Key works — ${model} available`)
    // A 1-token call (fraction of a cent) — the only way to confirm the account has credit
    try {
      await client.messages.create({ model: 'claude-haiku-4-5', max_tokens: 1, messages: [{ role: 'user', content: 'ok' }] })
      ok('Account has credit — AI calls will run')
    } catch (e: any) {
      if (/credit balance/i.test(e?.message ?? '')) {
        fail('The Anthropic account has no credits. Add credits at console.anthropic.com → Plans & Billing.')
        return false
      }
      throw e
    }
    return true
  } catch (e: any) {
    if (e instanceof Anthropic.AuthenticationError) fail('Anthropic rejected the key (401). Check ANTHROPIC_API_KEY.')
    else if (e instanceof Anthropic.NotFoundError || e instanceof Anthropic.PermissionDeniedError) fail(`Key works but has no access to ${model}. Set ANTHROPIC_MODEL in apps/api/.env.`)
    else fail(`Could not reach the Anthropic API: ${e.message}`)
    return false
  }
}

async function uploads() {
  const dir = path.resolve(process.env.UPLOAD_DIR || 'uploads')
  fs.mkdirSync(dir, { recursive: true })
  console.log('\nFiles')
  ok(`Upload folder ready: ${dir}`)
}

console.log('CNC MES setup')
const dbOk = await database()
const aiOk = (process.env.AI_PROVIDER || '').toLowerCase() === 'azure' ? await azure() : await claude()
await uploads()
console.log(dbOk && aiOk
  ? '\nAll set. Start the app with:  bun run dev   (or ./start.ps1)\n'
  : `\nFix the ✘ items above, then run  bun run setup  again.${dbOk && !aiOk ? ' (The app runs without AI; AI buttons stay disabled.)' : ''}\n`)
process.exit(dbOk ? 0 : 1)
