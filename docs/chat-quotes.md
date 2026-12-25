# Chat quotations (CellMate ↔ CNC MES)

A CellMate user with the **Quotations** permission sends a quote request from chat (customer, part, material,
quantities, 2D drawing, 3D model, notes). It lands here in **Sales → Chat quotes** as a quote part, kept apart from
the item master. The shop works it through (drawing read and approved, routing with tools and inserts, price) and
the quotation PDF goes back to the user's chat by itself. A won quote converts to a real item.

Module: `chat_quotes` (paid extra, off by default; Super admin → Company → Modules). Permissions:
`chatquotes.view`, `chatquotes.edit`, `chatquotes.connect`. Plan of all steps: pay as you use, no limits.

## Built so far

| Step | What | State |
|---|---|---|
| 1 | QR pairing: Admin → CellMate (MES) ↔ Admin → CNC MES (CellMate) | built |
| 2 | Quote requests in, engineer prices them by hand, quotation PDF out to the chat | built |
| 3–8 | Drawing reading, routing with tool / insert prices (market price when the shop has none), auto-send, convert to item, billing per quote + AI, retry queue, app releases | planned |

## Connecting (step 1)

1. MES: **Admin → CellMate → Show QR code** (`chatquotes.connect`). The code is valid 5 minutes and works once.
2. CellMate admin: **Admin → CNC MES → Scan QR code** (phone) or paste the code (computer: **Copy code** in the MES).
3. Both screens show the same 6 digits. The MES admin types them in the MES → **Connected**.

**New QR code** ends the current connection at once (until the new code is scanned). **Disconnect** on either side
ends it; the other side is told with a signed call, and notices by itself on its next call anyway.

### Security

- Each server makes its own X25519 key pair. The MES public key and a one-time secret travel in the QR; the CellMate
  server sends its public key with the secret (`POST /api/v1/chat-link/pair`, 10 tries a minute per IP).
- Both derive the link key: `HKDF-SHA256(X25519, salt "<mes pub>|<cellmate pub>", "cellmate-mes link v1")`. The 6
  digits are an HKDF of the link key: equal digits prove both hold the same key (nobody in between). A wrong code
  typed in the MES is audited.
- Every later call, both ways, is signed: `X-Link-Id`, `X-Link-Time`, `X-Link-Nonce`, `X-Link-Body-Sha256`,
  `X-Link-Signature = HMAC-SHA256(linkKey, "METHOD\npath?query\ntime\nnonce\nbody sha256")`. Older or newer than 5
  minutes, or a nonce seen before: refused. The body hash is taken over the exact bytes (`app.ts` keeps the raw body
  for `/api/v1/chat-link/*` only).
- At rest: MES — the link key (and, until scanned, the private key) sealed with `SECRETS_KEY`
  (`services/secretBox.ts`); the pairing secret only as a hash; the private key is wiped once the link key exists.
  CellMate — the link key sealed with its `SECRETS_KEY` (or a key derived from `TURN_SECRET`).
- The CellMate server only calls an `https` MES address with a public host name (a pasted code can't make it call
  into its own network).
- Audit: `CHAT_LINK_QR_CREATED`, `CHAT_LINK_SCANNED`, `CHAT_LINK_CODE_WRONG`, `CHAT_LINK_CONNECTED`,
  `CHAT_LINK_REVOKED` (MES); `mes.paired`, `mes.disconnected` (CellMate).

The cryptography lives in `apps/api/src/modules/chatQuotes/linkCrypto.ts` here and `apps/server/src/mesLink.ts` in
the CellMate repository; both test suites check the same fixed vectors.

## Requests and quotations (step 2)

**In CellMate** (Android, iPhone, desktop, browser): **Quotations** appears in the menu (phone: chat list ⋮; computer:
the left rail) when the company's MES is connected and the user has the **Quotations** right (Admin → Rights; admins
always). **New quote**: customer, part, part no., material, 1–6 quantities, needed by, notes, 2D drawing and/or 3D
model (max 6 files, 50 MB each; allowed types per kind in `ALLOWED_EXT`). The screen tells the user honestly that
this goes to the MES over HTTPS and is not end-to-end encrypted like chats.

**In the MES**: **Sales → Chat quotes** (`chatquotes.view`). Open a request → **Make quote** creates a quick quote
(the temporary quote part, kept apart from items; needs Quick quote rights to price it) → price it there →
**Preview PDF** → **Send to chat** (`chatquotes.edit`). Sending again sends the next revision (Rev 0, 1, 2…). The
requester sees *Being priced* → *Quotation ready* with the price per quantity, opens the PDF, and marks **Won** /
**Lost** (or **Withdraw** before it is quoted).

Statuses: `RECEIVED` → `IN_PROGRESS` → `QUOTED` → `WON` / `LOST`; `NEED_INFO`; `CANCELLED`.

### How it travels

- Request: app → CellMate server (checks the right, sets *who* sent it — the app cannot) → signed call
  `POST /api/v1/chat-link/requests` → MES. Sending the same request again (same CellMate id) gives the same request.
- Files: the MES answers with one **upload ticket** per file: `PUT /api/v1/chat-files/<ticket>`, valid 5 minutes,
  usable once (`chat_quote_uploads` PENDING → UPLOADING → DONE). The ticket is `base64url(json).HMAC` with a key
  derived from the link key, so it dies with the connection. Phones and the desktop app upload straight to the MES;
  the browser app (which may only talk to its own server) goes through `PUT /v1/quotes/relay` on the CellMate server,
  which streams it on — never stores it — and only to this company's MES `chat-files` address. Files that did not
  arrive show as *Not received yet* with **Send again** (fresh tickets).
- Stored at `tenantUploadDir()/chat-quotes/<request>/`, counted in the company's storage.
- Quotation back: **Send to chat** writes the PDF and a `QUOTE` event to the outbox (`chat_quote_events`). The outbox
  sends signed `POST /v1/integrations/mes/events` to CellMate every 30 s and right after each change, retrying with
  back-off (30 s doubling, max 1 h). CellMate tells only the requester's apps to reload (content-free push when
  offline) and ignores an event id it has seen.
- PDF download: a 5-minute ticket (`POST /requests/:id/pdf` → `GET /api/v1/chat-files/<ticket>`).
- The PDF shows prices in "Rs." (the PDF's built-in fonts have no ₹ sign). Internal notes and costs never leave the
  MES; the CellMate view has no costs or file paths.
- Audit: `CHAT_QUOTE_STARTED`, `CHAT_QUOTE_SENT`, `CHAT_QUOTE_OUTCOME` (MES); `quote.requested`, `quote.outcome`
  (CellMate).

## Tables

`chat_links` (one not REVOKED at a time), `chat_quote_requests` (CQ-26-00001, unique per link + CellMate id),
`chat_quote_files`, `chat_quote_uploads` (upload tickets), `chat_quote_events` (outbox to CellMate, retried), `chat_quote_messages`. Nothing is written to
items, drawings or routings until a quote is converted.
