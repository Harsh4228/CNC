import * as fs from 'fs'
import * as path from 'path'
import { defineConfig } from 'drizzle-kit'

// Hosted Postgres (Aiven) signs with its own CA: with DATABASE_CA_CERT set, drizzle-kit (migrate / studio)
// verifies the server like the app does (src/config/dbSsl.ts). Without it the URL is used as is (local DB).
const url = process.env.DATABASE_URL!
const caFile = process.env.DATABASE_CA_CERT?.trim()

function credentials() {
  if (!caFile) return { url }
  const u = new URL(url)
  return {
    host: u.hostname,
    port: Number(u.port || 5432),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.replace(/^\//, ''),
    // drizzle-kit commands run in apps/api (bun run db:… / the root scripts), so the path is relative to it
    ssl: { ca: fs.readFileSync(path.resolve(caFile), 'utf8'), rejectUnauthorized: true },
  }
}

export default defineConfig({
  schema: './src/db/schema/index.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: credentials(),
  // Fail on ambiguous changes instead of guessing (e.g. a rename vs drop + add)
  strict: true,
  verbose: true,
})
