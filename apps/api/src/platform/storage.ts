// Recounts a company's stored files from disk into tenants.storage_used_bytes. The running counter
// (limits.ts trackStorageDelta) only sees files added after it existed; a recount also picks up older files.
// Runs at API start, from the super admin panel (Company → Recount storage) and `bun run platform recalc-storage`.
import * as fs from 'fs'
import * as path from 'path'
import { eq, isNotNull } from 'drizzle-orm'
import { env } from '@/config/env'
import { platformDb } from './db'
import { tenants } from './schema'
import { forgetTenant } from './registry'

/** Total size of the files under `dir` (sub-folders included when `recursive`). Missing folder → 0. */
const sumDir = async (dir: string, recursive: boolean): Promise<number> => {
  let entries: fs.Dirent[]
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }) } catch { return 0 }
  let total = 0
  for (const e of entries) {
    const full = path.join(dir, e.name)
    try {
      if (e.isDirectory()) { if (recursive) total += await sumDir(full, true) }
      else if (e.isFile()) total += (await fs.promises.stat(full)).size
    } catch { /* removed meanwhile */ }
  }
  return total
}

type Row = Pick<typeof tenants.$inferSelect, 'id' | 'slug' | 'legacyRootUploads'>

/**
 * Bytes a company stores: its folder UPLOAD_DIR/<slug>/, plus — only for the company adopted from the
 * single-company install — the older files lying directly in UPLOAD_DIR (not the other companies' folders).
 */
export const measureStorage = async (t: Row): Promise<number> => {
  const root = path.resolve(env.UPLOAD_DIR)
  let total = await sumDir(path.join(root, t.slug), true)
  if (t.legacyRootUploads) total += await sumDir(root, false)
  return total
}

const save = async (t: Row) => {
  const bytes = await measureStorage(t)
  await platformDb.update(tenants).set({ storageUsedBytes: bytes }).where(eq(tenants.id, t.id))
  forgetTenant(t.slug)   // the company's quota check sees the new total at once
  return bytes
}

const cols = { id: tenants.id, slug: tenants.slug, legacyRootUploads: tenants.legacyRootUploads }

/** Recount one company; returns its bytes, or null when there is no such company. */
export const recountTenantStorage = async (id: string): Promise<number | null> => {
  const [t] = await platformDb.select(cols).from(tenants).where(eq(tenants.id, id)).limit(1)
  return t ? save(t) : null
}

/** Recount every company that has a database (any status). */
export const recountAllStorage = async (): Promise<{ slug: string; bytes: number }[]> => {
  const rows = await platformDb.select(cols).from(tenants).where(isNotNull(tenants.dbName))
  const out: { slug: string; bytes: number }[] = []
  for (const t of rows) out.push({ slug: t.slug, bytes: await save(t) })
  return out
}
