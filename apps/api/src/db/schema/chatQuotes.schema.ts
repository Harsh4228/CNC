// Chat quotations (docs/chat-quotes.md): the company's CellMate chat server is paired with this MES by a QR code;
// CellMate users with the "Quotations" right send quote requests (part, quantities, 2D drawing, 3D model); the
// MES prices them as quote parts (quick_quotes — kept apart from the item master) and sends the quotation PDF back.
import { pgTable, uuid, varchar, timestamp, text, integer, jsonb, index, uniqueIndex, date, numeric } from 'drizzle-orm/pg-core'
import { vendors } from './master.schema'
import { quickQuotes } from './quickQuote.schema'
import type { ChatQuoteGeometry, ChatQuotePlan, ChatQuoteReading } from '@/modules/chatQuotes/types'

/**
 * The pairing with one CellMate company. One link at a time is not REVOKED.
 *   PENDING — QR shown, waiting to be scanned (pairing secret valid until pairingExpiresAt)
 *   SCANNED — the CellMate server answered; both screens show the same 6-digit code, the MES admin confirms it
 *   ACTIVE  — connected: every call between the two servers is signed with the link key
 *   REVOKED — regenerated or disconnected; its keys are wiped
 * Keys: the MES private key and the derived link key are stored sealed (services/secretBox, SECRETS_KEY).
 */
export const chatLinks = pgTable('chat_links', {
  id: uuid('id').primaryKey().defaultRandom(),
  status: varchar('status', { length: 20 }).notNull().default('PENDING'),
  /** sha256 of the one-time pairing secret in the QR */
  pairingSecretHash: varchar('pairing_secret_hash', { length: 100 }),
  pairingExpiresAt: timestamp('pairing_expires_at'),
  /** X25519, raw public key (base64url) — in the QR */
  mesPublicKey: varchar('mes_public_key', { length: 100 }).notNull(),
  /** X25519 private key (pkcs8 DER, base64), sealed */
  mesPrivateKey: text('mes_private_key'),
  /** The CellMate server's raw public key, its address and company */
  peerPublicKey: varchar('peer_public_key', { length: 100 }),
  peerUrl: varchar('peer_url', { length: 300 }),
  peerCompany: varchar('peer_company', { length: 100 }),
  peerCompanyName: varchar('peer_company_name', { length: 255 }),
  /** HKDF(X25519) link key, sealed — signs every call both ways */
  linkKey: text('link_key'),
  /** The 6 digits both screens show before the MES admin confirms */
  confirmCode: varchar('confirm_code', { length: 6 }),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  scannedAt: timestamp('scanned_at'),
  connectedAt: timestamp('connected_at'),
  connectedBy: uuid('connected_by'),
  revokedAt: timestamp('revoked_at'),
  revokedBy: uuid('revoked_by'),
  lastUsedAt: timestamp('last_used_at'),
}, (t) => ({
  statusIdx: index('chat_links_status_idx').on(t.status),
}))

/** A quote request sent from CellMate. Its quote part is a quick_quotes row (not an item) until converted. */
export const chatQuoteRequests = pgTable('chat_quote_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** CQ-26-00001 */
  requestNo: varchar('request_no', { length: 50 }).notNull().unique(),
  linkId: uuid('link_id').notNull().references(() => chatLinks.id),
  /** CellMate's own id of the request: a resent request is the same request (no duplicates) */
  externalId: varchar('external_id', { length: 100 }).notNull(),
  /** Who sent it in CellMate (account id and full name) */
  requestedBy: varchar('requested_by', { length: 150 }).notNull(),
  requestedByName: varchar('requested_by_name', { length: 255 }),
  customerName: varchar('customer_name', { length: 255 }).notNull(),
  customerId: uuid('customer_id').references(() => vendors.id),
  partName: varchar('part_name', { length: 255 }).notNull(),
  partNo: varchar('part_no', { length: 100 }),
  material: varchar('material', { length: 255 }),
  /**
   * WITH_MATERIAL — the shop buys the material and charges it (full input weight); JOB_WORK — the customer supplies the
   * material free of cost, only the machining is charged (SAC for job work on the quotation). Chosen in CellMate.
   */
  supply: varchar('supply', { length: 20 }).notNull().default('WITH_MATERIAL'),
  /** Quantities to price (quantity breaks), e.g. [100, 500, 1000] */
  quantities: jsonb('quantities').$type<number[]>().notNull().default([]),
  neededBy: date('needed_by'),
  notes: text('notes'),
  /** RECEIVED → IN_PROGRESS → QUOTED (PDF sent) → WON / LOST; NEED_INFO while a question waits; CANCELLED */
  status: varchar('status', { length: 20 }).notNull().default('RECEIVED'),
  quickQuoteId: uuid('quick_quote_id').references(() => quickQuotes.id, { onDelete: 'set null' }),
  /** The quotation PDF last sent (revision 0 = first) */
  quoteRevision: integer('quote_revision').notNull().default(-1),
  pdfPath: varchar('pdf_path', { length: 500 }),
  quotedAt: timestamp('quoted_at'),
  // Step 3 — the drawing read by the AI (or reused / typed), corrected and approved by the engineer (types.ts)
  /** NONE | RUNNING | DONE | FAILED | APPROVED */
  readingStatus: varchar('reading_status', { length: 12 }).notNull().default('NONE'),
  reading: jsonb('reading').$type<ChatQuoteReading>(),
  readingError: text('reading_error'),
  drawingApprovedAt: timestamp('drawing_approved_at'),
  drawingApprovedBy: uuid('drawing_approved_by'),
  /** From the 3D model: size, stock size, input weight (types.ts) */
  geometry: jsonb('geometry').$type<ChatQuoteGeometry>(),
  // Step 4 — the routing with tools, inserts and material cost (types.ts), approved by the engineer
  /** NONE | RUNNING | DONE | FAILED | APPROVED */
  planStatus: varchar('plan_status', { length: 12 }).notNull().default('NONE'),
  plan: jsonb('plan').$type<ChatQuotePlan>(),
  planError: text('plan_error'),
  routingApprovedAt: timestamp('routing_approved_at'),
  routingApprovedBy: uuid('routing_approved_by'),
  /** The status to go back to when the requester answers the shop's question (NEED_INFO) */
  statusBeforeQuestion: varchar('status_before_question', { length: 20 }),
  /** Step 8 — the files of a lost / withdrawn request were removed (after 180 days); the request itself stays */
  filesRemovedAt: timestamp('files_removed_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, (t) => ({
  externalIdx: uniqueIndex('chat_quote_requests_external_idx').on(t.linkId, t.externalId),
  statusIdx: index('chat_quote_requests_status_idx').on(t.status),
  createdIdx: index('chat_quote_requests_created_idx').on(t.createdAt),
}))

/** Files of a request: the 2D drawing, the 3D model, anything else. Stored in the company's upload folder. */
export const chatQuoteFiles = pgTable('chat_quote_files', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestId: uuid('request_id').notNull().references(() => chatQuoteRequests.id, { onDelete: 'cascade' }),
  /** DRAWING | MODEL | OTHER */
  kind: varchar('kind', { length: 20 }).notNull(),
  fileName: varchar('file_name', { length: 255 }).notNull(),
  filePath: varchar('file_path', { length: 500 }).notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  sha256: varchar('sha256', { length: 64 }).notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  requestIdx: index('chat_quote_files_request_idx').on(t.requestId),
  shaIdx: index('chat_quote_files_sha_idx').on(t.sha256),
}))

/**
 * A file the CellMate app is about to upload. The app sends it straight to the MES with a short signed ticket for
 * this row (the chat server never sees the drawing); the row is used once: PENDING → UPLOADING → DONE (a
 * chat_quote_files row). A failed upload goes back to PENDING and needs a new ticket.
 */
export const chatQuoteUploads = pgTable('chat_quote_uploads', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestId: uuid('request_id').notNull().references(() => chatQuoteRequests.id, { onDelete: 'cascade' }),
  /** DRAWING | MODEL | OTHER */
  kind: varchar('kind', { length: 20 }).notNull(),
  fileName: varchar('file_name', { length: 255 }).notNull(),
  /** The size the app announced: the upload may not be bigger */
  sizeBytes: integer('size_bytes').notNull(),
  /** PENDING | UPLOADING | DONE */
  status: varchar('status', { length: 12 }).notNull().default('PENDING'),
  /** The newest ticket's end: an older or newer ticket is refused */
  expiresAt: timestamp('expires_at').notNull(),
  fileId: uuid('file_id').references(() => chatQuoteFiles.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  doneAt: timestamp('done_at'),
}, (t) => ({
  requestIdx: index('chat_quote_uploads_request_idx').on(t.requestId),
}))

/**
 * What the MES tells CellMate (status changes, questions, the quotation PDF): written in the same transaction as
 * the change, then delivered by the outbox (signed POST to the CellMate server) with retries — nothing is lost
 * when either server restarts, and CellMate ignores an event it already has (same id).
 */
export const chatQuoteEvents = pgTable('chat_quote_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestId: uuid('request_id').notNull().references(() => chatQuoteRequests.id, { onDelete: 'cascade' }),
  /** STATUS | MESSAGE | QUOTE */
  kind: varchar('kind', { length: 20 }).notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  /** The person who wrote it in the MES (MESSAGE / QUOTE) */
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  sentAt: timestamp('sent_at'),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: timestamp('next_attempt_at').notNull().defaultNow(),
  lastError: text('last_error'),
}, (t) => ({
  requestIdx: index('chat_quote_events_request_idx').on(t.requestId),
  pendingIdx: index('chat_quote_events_pending_idx').on(t.sentAt, t.nextAttemptAt),
}))

/** Replies and messages from the CellMate user on a request (answers to the shop's questions, extra notes). */
export const chatQuoteMessages = pgTable('chat_quote_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestId: uuid('request_id').notNull().references(() => chatQuoteRequests.id, { onDelete: 'cascade' }),
  /** CHAT (from the CellMate user) | SHOP (from the MES) */
  direction: varchar('direction', { length: 10 }).notNull(),
  /** CellMate's id of the message (idempotent) or the MES event id */
  externalId: varchar('external_id', { length: 100 }),
  author: varchar('author', { length: 255 }),
  body: text('body').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  requestIdx: index('chat_quote_messages_request_idx').on(t.requestId, t.createdAt),
  externalIdx: uniqueIndex('chat_quote_messages_external_idx').on(t.requestId, t.externalId),
}))

/**
 * Step 7 — what a quote request is billed besides its AI (ai_usage rows with ref 'chat_quote:<id>'): the quotation
 * fee, once per request when its first PDF is sent (revisions are free). The amount is the platform's fee at that
 * moment, kept here so a later price change never changes an old bill.
 */
export const chatQuoteCharges = pgTable('chat_quote_charges', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestId: uuid('request_id').notNull().references(() => chatQuoteRequests.id, { onDelete: 'cascade' }),
  /** QUOTE_FEE */
  kind: varchar('kind', { length: 20 }).notNull(),
  /** The quotation revision that caused it */
  revision: integer('revision').notNull(),
  amountInr: numeric('amount_inr', { precision: 12, scale: 2 }).notNull(),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  onceIdx: uniqueIndex('chat_quote_charges_once_idx').on(t.requestId, t.kind),
  createdIdx: index('chat_quote_charges_created_idx').on(t.createdAt),
}))
