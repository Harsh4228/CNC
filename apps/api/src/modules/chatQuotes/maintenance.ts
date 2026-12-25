// Step 8 — keeping chat quotations tidy (docs/chat-quotes.md): the files of a request that was lost or withdrawn
// (LOST / CANCELLED) and not touched for 180 days are removed — the drawings, models and quotation PDFs in
// tenantUploadDir()/chat-quotes/<request>/ and their chat_quote_files rows. The request itself stays with its number,
// prices and history (files_removed_at says when its files went). Nothing outside that folder is ever deleted.
// Once a day for every active company with chat quotations (read-only companies are not in activeTenants(), so a
// company whose plan ended keeps its files until it renews); the first run a few minutes after start.
import fs from 'fs'
import path from 'path'
import { and, eq, inArray, isNull, lt, ne } from 'drizzle-orm'
import { db } from '@/config/database'
import { chatQuoteFiles, chatQuoteRequests, chatQuoteUploads } from '@/db/schema'
import { writeAudit } from '@/services/auditLog'
import { activeTenants } from '@/platform/registry'
import { runInTenant } from '@/platform/context'
import { tenantUploadDir } from '@/platform/uploads'
import { trackStorageDelta } from '@/platform/limits'

export const RETENTION_DAYS = 180
export const DAY_MS = 86_400_000
export const FIRST_RUN_MS = 5 * 60_000
/** Requests cleaned per company per run (the rest the next day) */
const BATCH = 200
const ENDED = ['LOST', 'CANCELLED']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ── Pure rules (tests/chatQuotesHealth.test.ts) ──────────────────────────────────────────────────────────────────

/** Requests last changed before this are due */
export const cleanupCutoff = (now: Date, days = RETENTION_DAYS) => new Date(now.getTime() - days * DAY_MS)

/** Lost or withdrawn, files still there, untouched for the retention time */
export const isDueForCleanup = (r: { status: string; updatedAt: Date; filesRemovedAt: Date | null }, now: Date, days = RETENTION_DAYS) =>
  ENDED.includes(r.status) && !r.filesRemovedAt && r.updatedAt.getTime() < cleanupCutoff(now, days).getTime()

/** The folder of one request's files; null when the id is not a uuid (never a path built from anything else) */
export const requestFolderOf = (uploadRoot: string, requestId: string) =>
  UUID.test(requestId) ? path.resolve(uploadRoot, 'chat-quotes', requestId) : null

/** Whether `file` lies inside `folder` (not the folder itself, not a sibling that only starts with the same name) */
export const insideFolder = (file: string, folder: string) => {
  const rel = path.relative(path.resolve(folder), path.resolve(file))
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
}

// ── With the database and the disk ───────────────────────────────────────────────────────────────────────────────

/** Every file under a folder (with sizes), only ever inside it */
const filesUnder = async (folder: string, out: { file: string; bytes: number }[] = []) => {
  let entries: fs.Dirent[]
  try { entries = await fs.promises.readdir(folder, { withFileTypes: true }) } catch { return out }
  for (const e of entries) {
    const p = path.join(folder, e.name)
    if (e.isSymbolicLink()) continue
    if (e.isDirectory()) await filesUnder(p, out)
    else if (e.isFile()) out.push({ file: p, bytes: (await fs.promises.stat(p)).size })
  }
  return out
}

/** Deletes the files of one request (rows first, in a transaction; then the disk). Returns what went. */
const cleanRequest = async (requestId: string, now: Date) => {
  const folder = requestFolderOf(tenantUploadDir(), requestId)
  if (!folder) return null
  const gone = await db.transaction(async (tx) => {
    // Checked again under a lock: the requester may have marked it won a moment ago
    const [r] = await tx.select({ id: chatQuoteRequests.id, requestNo: chatQuoteRequests.requestNo, status: chatQuoteRequests.status, updatedAt: chatQuoteRequests.updatedAt, filesRemovedAt: chatQuoteRequests.filesRemovedAt })
      .from(chatQuoteRequests).where(eq(chatQuoteRequests.id, requestId)).for('update')
    if (!r || !isDueForCleanup(r, now)) return null
    const files = await tx.select({ fileName: chatQuoteFiles.fileName, sizeBytes: chatQuoteFiles.sizeBytes }).from(chatQuoteFiles).where(eq(chatQuoteFiles.requestId, requestId))
    await tx.delete(chatQuoteFiles).where(eq(chatQuoteFiles.requestId, requestId))
    // Files announced but never sent: no late upload may land in a cleaned request
    await tx.delete(chatQuoteUploads).where(and(eq(chatQuoteUploads.requestId, requestId), ne(chatQuoteUploads.status, 'DONE')))
    // updated_at stays: the request did not change for its requester
    await tx.update(chatQuoteRequests).set({ filesRemovedAt: now }).where(eq(chatQuoteRequests.id, requestId))
    await writeAudit(tx, {
      userId: null, action: 'CHAT_QUOTE_FILES_REMOVED', entityType: 'chat_quote_request', entityId: requestId,
      oldValues: { requestNo: r.requestNo, status: r.status, files: files.map((f) => f.fileName) },
      newValues: { reason: `${r.status.toLowerCase()} and unchanged for ${RETENTION_DAYS} days` },
    })
    return { requestNo: r.requestNo }
  })
  if (!gone) return null
  // The folder holds the request's files and its quotation PDFs — all counted in the company's storage
  let bytes = 0, count = 0
  for (const f of await filesUnder(folder)) {
    if (!insideFolder(f.file, folder)) continue
    try { await fs.promises.unlink(f.file); bytes += f.bytes; count++ } catch (err) { console.error(`[chat-quotes] cleanup: cannot delete ${f.file}:`, err) }
  }
  await fs.promises.rm(folder, { recursive: true, force: true }).catch(() => { /* not empty or already gone: left */ })
  if (bytes) await trackStorageDelta(-bytes)
  return { ...gone, bytes, count }
}

/** One company (inside runInTenant): the due requests, oldest first, at most BATCH. Never throws for one request. */
export const cleanupCompany = async (now = new Date()) => {
  const due = await db.select({ id: chatQuoteRequests.id }).from(chatQuoteRequests)
    .where(and(inArray(chatQuoteRequests.status, ENDED), isNull(chatQuoteRequests.filesRemovedAt), lt(chatQuoteRequests.updatedAt, cleanupCutoff(now))))
    .orderBy(chatQuoteRequests.updatedAt).limit(BATCH)
  let requests = 0, files = 0, bytes = 0
  for (const { id } of due) {
    try {
      const r = await cleanRequest(id, now)
      if (r) { requests++; files += r.count; bytes += r.bytes }
    } catch (err) {
      console.error(`[chat-quotes] cleanup of request ${id} failed:`, err)
    }
  }
  return { requests, files, bytes }
}

/** Daily, every company with chat quotations. Returns a function that stops it. */
export const startChatQuoteCleanup = (): (() => void) => {
  let running = false
  const sweep = async () => {
    if (running) return
    running = true
    try {
      for (const tenant of await activeTenants()) {
        if (!tenant.modules.has('chat_quotes')) continue
        try {
          const r = await runInTenant(tenant, () => cleanupCompany())
          if (r.requests) console.log(`[chat-quotes] ${tenant.slug}: files of ${r.requests} lost / withdrawn request(s) removed (${r.files} file(s), ${(r.bytes / 1048576).toFixed(1)} MB)`)
        } catch (err) {
          console.error(`[chat-quotes] cleanup of ${tenant.slug} failed:`, err)
        }
      }
    } catch (err) {
      console.error('[chat-quotes] cleanup: listing companies failed:', err)
    } finally {
      running = false
    }
  }
  const first = setTimeout(() => { void sweep() }, FIRST_RUN_MS)
  const daily = setInterval(() => { void sweep() }, DAY_MS)
  first.unref?.()
  daily.unref?.()
  return () => { clearTimeout(first); clearInterval(daily) }
}
