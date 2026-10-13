/**
 * SSL for the Postgres connection. Hosted Postgres (Aiven) signs its servers with its own CA:
 * set DATABASE_CA_CERT to that CA file (e.g. certs/aiven-ca.pem, relative to apps/api) and the server
 * certificate is fully verified. Without it the URL's ?sslmode decides (a local database needs none).
 * Shared by the API, db:setup and the seed — no env validation here on purpose.
 */
import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'

export function pgSsl(): { ca: string; rejectUnauthorized: true } | undefined {
  const file = process.env.DATABASE_CA_CERT?.trim()
  if (!file) return undefined
  // Relative to where the command runs, else to apps/api. From source this file is apps/api/src/config/ (two
  // levels up); in the bundled dist/main.js it is apps/api/dist/ (one level up), and the repo root may be the cwd.
  const here = path.dirname(fileURLToPath(import.meta.url))
  const roots = [path.resolve(here, '../..'), path.resolve(here, '..'), path.resolve('apps/api')]
  const apiRoot = roots.find(r => fs.existsSync(path.join(r, 'package.json')) && fs.existsSync(path.join(r, 'drizzle'))) ?? roots[0]
  const full = [path.resolve(file), ...roots.map(r => path.resolve(r, file))].find(p => fs.existsSync(p)) ?? path.resolve(apiRoot, file)
  if (!fs.existsSync(full)) {
    throw new Error(`DATABASE_CA_CERT points to ${full}, which does not exist. Download the CA certificate from the database provider (Aiven: service Overview → CA certificate) and save it there.`)
  }
  return { ca: fs.readFileSync(full, 'utf8'), rejectUnauthorized: true }
}

/** Connection options with SSL added when a CA certificate is configured. */
export const withSsl = <T extends Record<string, unknown>>(opts: T) => {
  const ssl = pgSsl()
  return ssl ? { ...opts, ssl } : opts
}
