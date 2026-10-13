// Run: bun test tests/db-audit.test.ts   (from apps/api)
//
// Pure checks of the database layer — nothing here connects to Postgres or runs drizzle-kit.
//  1. drizzle/meta/_journal.json ↔ drizzle/*.sql ↔ snapshots are consistent (order, ids, chain)
//  2. Every table / column / enum value / index of src/db/schema is created by some migration SQL
//  3. src/db/schema matches the latest snapshot (= "a schema change without a generated migration")
//  4. config/env.ts behaviour (run in a child process with a controlled environment, cwd outside apps/api so
//     bun does not load apps/api/.env)
//  5. utils/validation.ts edge cases that reach numeric / timestamp columns
// A failing test here is a finding — keep it failing until the code / migrations are fixed.
import { test, expect, describe } from 'bun:test'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { is } from 'drizzle-orm'
import { PgTable, getTableConfig, isPgEnum, type PgEnum } from 'drizzle-orm/pg-core'
import * as schema from '../src/db/schema'
import { reqNum, optNum, reqInt, reqDate, optDate, amount } from '../src/utils/validation'

const API = path.resolve(import.meta.dir, '..')
const DRIZZLE = path.join(API, 'drizzle')
const read = (p: string) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')

// ── Migration SQL model (cumulative, in journal order) ───────────────────────
interface Journal { entries: { idx: number; when: number; tag: string; version: string; breakpoints: boolean }[] }
const journal: Journal = JSON.parse(read(path.join(DRIZZLE, 'meta/_journal.json')))
const sqlFiles = fs.readdirSync(DRIZZLE).filter(f => f.endsWith('.sql')).sort()

const stripComments = (s: string) => s.replace(/--> statement-breakpoint/g, ';').replace(/--[^\n]*/g, '')
const allSql = journal.entries.map(e => stripComments(read(path.join(DRIZZLE, `${e.tag}.sql`)))).join('\n;\n')
const unq = (s: string) => s.replace(/"/g, '').replace(/^public\./, '')

/** table → set of columns, built by replaying CREATE TABLE / ADD COLUMN / DROP COLUMN / RENAME / DROP TABLE */
function replayTables(sqlText: string) {
  const tables = new Map<string, Set<string>>()
  const re = /CREATE TABLE(?: IF NOT EXISTS)?\s+("?[\w.]+"?(?:\."?\w+"?)?)\s*\(([\s\S]*?)\n\);|ALTER TABLE\s+(?:IF EXISTS\s+)?("?[\w.]+"?(?:\."?\w+"?)?)\s+ADD COLUMN(?: IF NOT EXISTS)?\s+"?(\w+)"?|ALTER TABLE\s+("?[\w.]+"?)\s+DROP COLUMN(?: IF EXISTS)?\s+"?(\w+)"?|ALTER TABLE\s+("?[\w.]+"?)\s+RENAME COLUMN\s+"?(\w+)"?\s+TO\s+"?(\w+)"?|DROP TABLE(?: IF EXISTS)?\s+("?[\w.]+"?)/g
  for (const m of sqlText.matchAll(re)) {
    if (m[1]) {
      const cols = new Set<string>()
      for (const line of m[2].split('\n')) {
        const c = line.trim().match(/^"(\w+)"\s/)
        if (c) cols.add(c[1])
      }
      const name = unq(m[1])
      const prev = tables.get(name)
      if (prev) for (const c of cols) prev.add(c) // CREATE TABLE IF NOT EXISTS on an existing table adds nothing in PG,
      else tables.set(name, cols)                // but keep the union so a re-create is not reported twice
    } else if (m[3]) tables.get(unq(m[3]))?.add(m[4])
    else if (m[5]) tables.get(unq(m[5]))?.delete(m[6])
    else if (m[7]) { const t = tables.get(unq(m[7])); if (t?.delete(m[8])) t.add(m[9]) }
    else if (m[10]) tables.delete(unq(m[10]))
  }
  return tables
}

function replayEnums(sqlText: string) {
  const enums = new Map<string, Set<string>>()
  for (const m of sqlText.matchAll(/CREATE TYPE\s+("?[\w.]+"?(?:\."?\w+"?)?)\s+AS ENUM\s*\(([^)]*)\)/g)) {
    enums.set(unq(m[1]), new Set([...m[2].matchAll(/'([^']*)'/g)].map(x => x[1])))
  }
  for (const m of sqlText.matchAll(/ALTER TYPE\s+("?[\w.]+"?(?:\."?\w+"?)?)\s+ADD VALUE(?: IF NOT EXISTS)?\s+'([^']*)'/g)) {
    enums.get(unq(m[1]))?.add(m[2])
  }
  for (const m of sqlText.matchAll(/DROP TYPE(?: IF EXISTS)?\s+("?[\w.]+"?(?:\."?\w+"?)?)/g)) enums.delete(unq(m[1]))
  return enums
}

const indexNamesInSql = new Set([...allSql.matchAll(/CREATE (?:UNIQUE )?INDEX(?: IF NOT EXISTS)?\s+"?(\w+)"?/g)].map(m => m[1]))
const constraintNamesInSql = new Set([...allSql.matchAll(/CONSTRAINT\s+"?(\w+)"?/g)].map(m => m[1]))
const sqlTables = replayTables(allSql)
const sqlEnums = replayEnums(allSql)

// ── Schema model ─────────────────────────────────────────────────────────────
const schemaTables = Object.values(schema).filter((v): v is PgTable => is(v, PgTable)).map(t => getTableConfig(t))
const schemaEnums = Object.values(schema).filter((v): v is PgEnum<[string, ...string[]]> => isPgEnum(v))

const lastTag = journal.entries[journal.entries.length - 1].tag
const lastSnapshot = JSON.parse(read(path.join(DRIZZLE, 'meta', `${lastTag.split('_')[0]}_snapshot.json`)))

// ── 1. Journal / files / snapshots ───────────────────────────────────────────
describe('migration journal', () => {
  test('every SQL file is in the journal and vice versa', () => {
    expect(journal.entries.map(e => `${e.tag}.sql`).sort()).toEqual(sqlFiles)
  })

  test('journal idx is 0..n-1 and tags are numbered in the same order', () => {
    journal.entries.forEach((e, i) => {
      expect(e.idx).toBe(i)
      expect(Number(e.tag.split('_')[0])).toBe(i)
    })
  })

  // The migrator applies a migration only when its `when` is AFTER the last applied one (drizzle-orm
  // pg-core/dialect.js migrate: `lastDbMigration.created_at < migration.folderMillis`). A merged migration with
  // an older timestamp is skipped silently on every database that already has a newer one.
  test('journal `when` strictly increases (else migrations are silently skipped)', () => {
    for (let i = 1; i < journal.entries.length; i++) {
      expect(journal.entries[i].when).toBeGreaterThan(journal.entries[i - 1].when)
    }
  })

  test('journal `when` is not in the future', () => {
    for (const e of journal.entries) expect(e.when).toBeLessThan(Date.now() + 60_000)
  })

  test('one snapshot per migration, chained by prevId', () => {
    let prev = '00000000-0000-0000-0000-000000000000'
    for (const e of journal.entries) {
      const f = path.join(DRIZZLE, 'meta', `${e.tag.split('_')[0]}_snapshot.json`)
      expect(fs.existsSync(f)).toBe(true)
      const s = JSON.parse(read(f))
      expect(s.prevId).toBe(prev)
      prev = s.id
    }
  })

  test('snapshot ids are unique', () => {
    const ids = journal.entries.map(e => JSON.parse(read(path.join(DRIZZLE, 'meta', `${e.tag.split('_')[0]}_snapshot.json`))).id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

// ── 2. Schema ↔ migration SQL ────────────────────────────────────────────────
describe('schema is created by the migrations', () => {
  test('sanity: the parsers found the schema and the migrations', () => {
    expect(schemaTables.length).toBeGreaterThan(90)
    expect(schemaEnums.length).toBeGreaterThan(50)
    expect(sqlTables.size).toBe(schemaTables.length)
    expect(sqlEnums.size).toBe(schemaEnums.length)
    expect(indexNamesInSql.size).toBeGreaterThan(10)
  })

  test('every pgTable has a CREATE TABLE (not dropped later)', () => {
    const missing = schemaTables.map(t => t.name).filter(n => !sqlTables.has(n))
    expect(missing).toEqual([])
  })

  test('every schema column is created (CREATE TABLE body or ADD COLUMN)', () => {
    const missing: string[] = []
    for (const t of schemaTables) {
      const cols = sqlTables.get(t.name)
      if (!cols) continue
      for (const c of t.columns) if (!cols.has(c.name)) missing.push(`${t.name}.${c.name}`)
    }
    expect(missing).toEqual([])
  })

  test('no table / column left in the migrations that the schema no longer has', () => {
    const schemaCols = new Map(schemaTables.map(t => [t.name, new Set(t.columns.map(c => c.name))]))
    const extra: string[] = []
    for (const [t, cols] of sqlTables) {
      const s = schemaCols.get(t)
      if (!s) { extra.push(t); continue }
      for (const c of cols) if (!s.has(c)) extra.push(`${t}.${c}`)
    }
    expect(extra).toEqual([])
  })

  test('every pgEnum and every enum value is created (CREATE TYPE / ADD VALUE)', () => {
    const problems: string[] = []
    for (const e of schemaEnums) {
      const vals = sqlEnums.get(e.enumName)
      if (!vals) { problems.push(`${e.enumName} (type missing)`); continue }
      for (const v of e.enumValues) if (!vals.has(v)) problems.push(`${e.enumName}.${v}`)
      for (const v of vals) if (!(e.enumValues as string[]).includes(v)) problems.push(`${e.enumName}.${v} (in DB, not in schema)`)
    }
    expect(problems).toEqual([])
  })

  test('every schema index / unique index is created', () => {
    const missing: string[] = []
    for (const t of schemaTables) for (const i of t.indexes) {
      const name = i.config.name
      if (name && !indexNamesInSql.has(name)) missing.push(`${t.name}: ${name}`)
    }
    expect(missing).toEqual([])
  })

  test('every FK of the schema has a constraint in the migrations', () => {
    const missing: string[] = []
    for (const t of schemaTables) for (const fk of t.foreignKeys) {
      const name = fk.getName()
      if (!constraintNamesInSql.has(name)) missing.push(name)
    }
    expect(missing).toEqual([])
  })
})

// ── 3. Schema ↔ latest snapshot (would `db:generate` produce a new migration?) ─
describe(`schema matches the latest snapshot (${lastTag})`, () => {
  const snapTables: Record<string, any> = lastSnapshot.tables

  test('same tables', () => {
    expect(schemaTables.map(t => t.name).sort()).toEqual(Object.values(snapTables).map((t: any) => t.name).sort())
  })

  test('same columns, types, NOT NULL, primary keys', () => {
    const diffs: string[] = []
    for (const t of schemaTables) {
      const st = snapTables[`public.${t.name}`]
      if (!st) continue
      const snapCols = new Set(Object.keys(st.columns))
      for (const c of t.columns) {
        const sc = st.columns[c.name]
        if (!sc) { diffs.push(`${t.name}.${c.name}: not in snapshot`); continue }
        snapCols.delete(c.name)
        const type = c.getSQLType()
        if (type !== sc.type) diffs.push(`${t.name}.${c.name}: type ${type} vs snapshot ${sc.type}`)
        if (c.notNull !== sc.notNull) diffs.push(`${t.name}.${c.name}: notNull ${c.notNull} vs snapshot ${sc.notNull}`)
        if (c.primary !== sc.primaryKey) diffs.push(`${t.name}.${c.name}: pk ${c.primary} vs snapshot ${sc.primaryKey}`)
        if (c.hasDefault !== ('default' in sc)) diffs.push(`${t.name}.${c.name}: default present ${c.hasDefault} vs snapshot ${'default' in sc}`)
      }
      for (const c of snapCols) diffs.push(`${t.name}.${c}: only in snapshot`)
    }
    expect(diffs).toEqual([])
  })

  test('same foreign keys and ON DELETE', () => {
    const diffs: string[] = []
    for (const t of schemaTables) {
      const st = snapTables[`public.${t.name}`]
      if (!st) continue
      const snapFks = { ...st.foreignKeys } as Record<string, any>
      for (const fk of t.foreignKeys) {
        const name = fk.getName()
        const sf = snapFks[name]
        if (!sf) { diffs.push(`${name}: not in snapshot`); continue }
        delete snapFks[name]
        const onDelete = fk.onDelete ?? 'no action'
        if (onDelete !== sf.onDelete) diffs.push(`${name}: onDelete ${onDelete} vs snapshot ${sf.onDelete}`)
      }
      for (const n of Object.keys(snapFks)) diffs.push(`${n}: only in snapshot`)
    }
    expect(diffs).toEqual([])
  })

  test('same indexes', () => {
    const diffs: string[] = []
    for (const t of schemaTables) {
      const st = snapTables[`public.${t.name}`]
      if (!st) continue
      const names = new Set(t.indexes.map(i => i.config.name))
      for (const n of names) if (n && !st.indexes[n]) diffs.push(`${t.name}: ${n} not in snapshot`)
      for (const n of Object.keys(st.indexes)) if (!names.has(n)) diffs.push(`${t.name}: ${n} only in snapshot`)
    }
    expect(diffs).toEqual([])
  })

  test('same column-level unique constraints', () => {
    const diffs: string[] = []
    for (const t of schemaTables) {
      const st = snapTables[`public.${t.name}`]
      if (!st) continue
      const schemaUq = new Set(t.columns.filter(c => c.isUnique).map(c => c.uniqueName ?? `${t.name}_${c.name}_unique`))
      for (const u of t.uniqueConstraints) schemaUq.add(u.getName())
      const snapUq = new Set(Object.keys(st.uniqueConstraints ?? {}))
      for (const u of schemaUq) if (!snapUq.has(u)) diffs.push(`${t.name}: ${u} not in snapshot`)
      for (const u of snapUq) if (!schemaUq.has(u)) diffs.push(`${t.name}: ${u} only in snapshot`)
    }
    expect(diffs).toEqual([])
  })

  test('same enums and values (order matters to Postgres)', () => {
    const snapEnums = Object.fromEntries(Object.values(lastSnapshot.enums as Record<string, any>).map((e: any) => [e.name, e.values]))
    const schemaE = Object.fromEntries(schemaEnums.map(e => [e.enumName, [...e.enumValues]]))
    expect(schemaE).toEqual(snapEnums)
  })
})

// ── Informational: hot foreign keys without an index (does not fail) ─────────
test('report: FK columns without a leading index (informational)', () => {
  const hot = new Set(['job_cards', 'job_card_logs', 'piece_logs', 'downtime_logs', 'job_time_logs', 'lot_tasks',
    'piece_operations', 'stock_ledger', 'notifications', 'inspections', 'tool_consumption_logs'])
  const out: string[] = []
  for (const t of schemaTables) {
    if (!hot.has(t.name)) continue
    const leading = new Set(t.indexes.map(i => (i.config.columns[0] as any)?.name).filter(Boolean))
    for (const fk of t.foreignKeys) {
      const col = fk.reference().columns[0].name
      if (!leading.has(col)) out.push(`${t.name}.${col}`)
    }
  }
  console.log(`[db-audit] FK columns without an index on hot tables (${out.length}):\n  ${out.join('\n  ')}`)
  expect(out.length).toBeGreaterThanOrEqual(0)
})

// ── 4. config/env.ts (child process: importing it calls process.exit on bad input) ─
describe('config/env.ts', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'envcheck-'))
  const envFile = path.join(API, 'src/config/env.ts').replace(/\\/g, '/')
  const run = (vars: Record<string, string>) => {
    const p = Bun.spawnSync([process.execPath, '-e',
      `const { env } = await import(${JSON.stringify(envFile)}); console.log(JSON.stringify({ PORT: env.PORT, NODE_ENV: env.NODE_ENV, CORS: env.CORS_ORIGIN, portIsNaN: Number.isNaN(env.PORT) }))`],
    { cwd: tmp, env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', ...vars } })
    return { code: p.exitCode, out: p.stdout.toString().trim(), err: p.stderr.toString() }
  }
  const base = { DATABASE_URL: 'postgres://u:p@127.0.0.1:1/x', JWT_SECRET: 'x'.repeat(40) }

  test('rejects a short JWT_SECRET (exit 1)', () => {
    expect(run({ ...base, JWT_SECRET: 'short' }).code).toBe(1)
  })

  test('rejects a missing DATABASE_URL (exit 1)', () => {
    expect(run({ JWT_SECRET: base.JWT_SECRET }).code).toBe(1)
  })

  // FINDING: the placeholder from .env.example is 46 characters and passes validation — a copied example file
  // runs in production with a publicly known signing key.
  // Fixed for production only: refused with NODE_ENV=production; development (local .env copied from the example)
  // only prints a warning so teammates are not blocked. A real secret in production still starts.
  test('FINDING: the .env.example placeholder JWT_SECRET is rejected', () => {
    const r = run({ ...base, NODE_ENV: 'production', JWT_SECRET: 'your-super-secret-jwt-key-change-in-production' })
    expect(r.code).toBe(1)
    expect(r.err).toContain('JWT_SECRET')
    expect(run({ ...base, NODE_ENV: 'production' }).code).toBe(0)
    expect(run({ ...base, JWT_SECRET: 'your-super-secret-jwt-key-change-in-production' }).code).toBe(0)
  })

  // FINDING: PORT=abc → Number('abc') = NaN is accepted (z.string().transform(Number), no .pipe(z.number()))
  test('FINDING: a non-numeric PORT is rejected', () => {
    const r = run({ ...base, PORT: 'abc' })
    expect(r.code).toBe(1)
  })

  // Documented behaviour, not a failure: with NODE_ENV unset the API runs as "development" (error stacks in
  // responses, non-Secure cookie). Asserts the current default so a change is noticed.
  test('NODE_ENV defaults to development when unset', () => {
    const r = run(base)
    expect(r.code).toBe(0)
    expect(JSON.parse(r.out).NODE_ENV).toBe('development')
  })
})

// ── 5. utils/validation.ts edge cases ────────────────────────────────────────
describe('utils/validation.ts', () => {
  test('reqNum hands numeric columns a string', () => {
    expect(reqNum.parse('12.5')).toBe('12.5')
    expect(reqNum.parse(3)).toBe('3')
  })

  test('reqNum: very small / large numbers become exponent strings (Postgres numeric accepts them)', () => {
    expect(reqNum.parse('0.0000001')).toBe('1e-7')
    expect(reqNum.parse(1e21)).toBe('1e+21')
  })

  test('reqNum / optNum reject non-numbers', () => {
    expect(reqNum.safeParse('abc').success).toBe(false)
    expect(optNum.safeParse('abc').success).toBe(false)
  })

  test('optNum: blank → null, negative rejected', () => {
    expect(optNum.parse('')).toBeNull()
    expect(optNum.safeParse(-1).success).toBe(false)
  })

  test('amount: blank → "0"', () => {
    expect(amount.parse('')).toBe('0')
    expect(amount.parse(null)).toBe('0')
  })

  test('money precision: binary floats are passed on as typed, the DB rounds (numeric(14,2))', () => {
    expect(amount.parse(0.1 + 0.2)).toBe('0.30000000000000004')
  })

  // FINDING (low): a required integer accepts "" and null as 0 (Number('') === 0, Number(null) === 0)
  test('FINDING: reqInt rejects an empty string', () => {
    expect(reqInt.safeParse('').success).toBe(false)
  })

  // FINDING (low): a required date accepts null as 1970-01-01 (new Date(null) === epoch)
  test('FINDING: reqDate rejects null', () => {
    expect(reqDate.safeParse(null).success).toBe(false)
  })

  test('optDate: blank → null; a YYYY-MM-DD string is UTC midnight (05:30 IST)', () => {
    expect(optDate.parse('')).toBeNull()
    expect((optDate.parse('2026-10-11') as Date).toISOString()).toBe('2026-10-11T00:00:00.000Z')
  })
})
