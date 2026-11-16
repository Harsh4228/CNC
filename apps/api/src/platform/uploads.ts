// Each company's uploaded files live in UPLOAD_DIR/<company code>/. Stored paths stay relative to the API folder
// ("uploads/<company>/<uuid>.pdf"), so the web app links them as /uploads/<company>/<uuid>.pdf and /uploads
// serves them only to that company's signed-in staff (middleware/auth.ts requireFileAccess).
import * as fs from 'fs'
import * as path from 'path'
import { env } from '@/config/env'
import { currentTenant } from './context'
import { trackStorageDelta } from './limits'

const made = new Set<string>()

/** This company's upload folder (created on first use). */
export const tenantUploadDir = (): string => {
  const dir = path.join(env.UPLOAD_DIR, currentTenant().slug)
  if (!made.has(dir)) {
    fs.mkdirSync(dir, { recursive: true })
    made.add(dir)
  }
  return dir
}

/**
 * Deletes a file and decrements the company's storage counter.
 * Safe to call with a path that doesn't exist — missing files are silently ignored.
 */
export const deleteTrackedFile = async (filePath: string): Promise<void> => {
  if (!filePath) return
  try {
    const stat = await fs.promises.stat(filePath)
    await fs.promises.unlink(filePath)
    await trackStorageDelta(-stat.size)
  } catch {
    // File already gone — no counter change needed
  }
}

/** Removes a company's whole folder (company deleted). Only ever a direct child of UPLOAD_DIR. */
export const removeTenantUploads = async (slug: string) => {
  const root = path.resolve(env.UPLOAD_DIR)
  const dir = path.resolve(root, slug)
  if (path.dirname(dir) !== root || !slug) return
  made.delete(path.join(env.UPLOAD_DIR, slug))
  await fs.promises.rm(dir, { recursive: true, force: true })
}
