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
| 3 | AI drawing reading (same file read once), 3D model stock and weight, engineer check, Approve drawing; Ask in chat | built |
| 4–5 | AI routing with tool / insert / material prices (market price when the shop has none), Approve routing sends the quotation | built |
| 6 | Convert a won quote to customer, item, drawing, routing (unknown tools listed for the toolroom) | built |
| 7 | Bill per quote: AI + ₹99 quotation fee once; company and super admin month views | built |
| 8 | Connection health with Retry now; files of lost quotes removed after 180 days | built |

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
always). **New quote**: customer, part, part no., material, **quote type**, 1–6 quantities, needed by, notes, 2D
drawing and/or 3D model (max 6 files, 50 MB each; allowed types per kind in `ALLOWED_EXT`). The screen tells the user
honestly that this goes to the MES over HTTPS and is not end-to-end encrypted like chats.

**Quote type** (`chat_quote_requests.supply`): **With material** (`WITH_MATERIAL`, the default — also for older apps
that do not send it): the shop buys the material and charges it on the full input weight. **Job work** (`JOB_WORK`):
the customer sends the material free of cost — the routing still works out the material and the input piece (bar,
block or casting envelope, `plan.material.stock`) but charges nothing for it (`suppliedByCustomer`, `planMaterialCost`
= 0, no material gaps); the PDF tells the customer what to send, prints the job-work SAC and job-work terms, and a won
job-work quote converts to a **Job work** item.

**The quotation PDF** (`quotePdf.ts`) is the company's letterhead from Admin → Company settings — document logo (PNG
or JPEG; other formats are left out), name, address with city and PIN, phone, email, GSTIN with PAN and state — then:
QUOTATION; To (customer, kind attn. the requester) beside quotation no. / Rev, date, valid till, enquiry date, our
ref. (Quick Quote no.); subject and opening; the item table (Sr., description with part no., drawing no. + revision,
material and supply, operations; HSN — or SAC for job work — from Company settings, job work falling back to SAC
998898; qty, unit, rate, amount) with one row per quantity; the order value per quantity (parts, one-time, taxable,
GST, grand total) and, for a single quantity, the amount in words; one-time charges; the material paragraph; numbered
terms (price basis, GST, payment, delivery with the date needed, validity, job work, then Sales → Quote settings' other
terms); notes; closing and **For <company> / Authorised Signatory**; a footer on every page. Estimates and internal
notes never print.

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

## Automatic: request in → quotation out

Only people the company admin gave the **Quotations** right send requests, so the whole chain runs by itself: the
drawing is read (or an earlier reading of the same file reused) → approved by itself when it has dimensions or a 3D
model → the routing is drafted → approved by itself → the quotation PDF goes to the chat when nothing is missing
(price there, nothing unpriced, CellMate connected, no question waiting). Each automatic approval is audited with
`automatic: true` (no user). A missing size or price never stops it: `modules/chatQuotes/estimates.ts` fills it with a
realistic estimate, named in the routing's assumptions and notes (internal screens only, never on the PDF):

| Missing | Estimate |
|---|---|
| Input weight (no 3D model we can measure — e.g. a Creo, Inventor or CATIA file) | From the drawing's largest Ø × longest length (inch drawings converted) as the bar / block it needs; a casting or forging is half of that envelope |
| Material on the drawing ("see material table") | The requester's material; one nobody prices → mild steel at the market rate |
| Machine type with no machine and no hour rate | Typical Indian job-shop rate (VMC ₹900/h, turning ₹600/h, HMC ₹1,500/h …) |
| Outside work price | Typical vendor price (engraving ₹15/pc, heat treatment ₹70/kg min ₹40 …) |

It stops and waits on the request page — with the reason on the card and in the log — only when it truly cannot go
on: no dimensions read and no model, AI off or its budget used up, CellMate not connected, a question waiting in chat.
Requests that stopped before they were sent — sent before an update that brought the automatic approvals or the
estimates, or cut off by a restart — go on by themselves once, a minute after the API starts (`resume.ts`): only
when never sent, received / in progress, quiet for 5 minutes, not older than 14 days and with no engineer approval
on them; a routing that stopped on missing numbers gets the estimates without a new AI call.
The engineer can always correct an estimate and send a revision. A reading the engineer
starts by hand (Read again) and a Re-plan the engineer starts are not approved by themselves: the engineer checks
them. When the engineer approves a drawing by hand, the routing after it is approved and sent by itself.

## Reading the drawing (step 3)

When a 2D drawing arrives, the MES first checks whether the same file (same sha256) was read for an earlier request;
if so that reading is copied at no AI cost ("Copied from CQ-…"). Otherwise, when AI is set up and the file is a PDF or
image, the AI reads it by itself (the same reader as item drawings), billed to the request. **Read drawing** / **Read
again** (`chatquotes.edit`) start it by hand; a reading quiet for 15 minutes counts as stopped and can be restarted.
The Reading card shows every dimension with its limits (worked out in code, not by the AI). Stock and input weight
come from the 3D model (STEP, IGES, Parasolid .x_t / .x_b, NX .prt, SolidWorks .sldprt, Solid Edge .par / .psm, STL, OBJ — see [3D model files](cam.md#3d-model-files): round bar Ø + 2 mm rounded up to a standard bar, length + 5 mm; else a block,
sides + 3 mm), else from the drawing's sizes or its stock note; density from the requested material (`materials.ts`);
every assumption is listed. The engineer corrects fields, rows, stock or density — or types the whole drawing by hand
when there is no AI — then **Approve drawing** (audited; a RECEIVED request becomes IN_PROGRESS, which CellMate shows
as "Being priced"), which starts the routing draft. **Re-open** is allowed until the routing is approved and drops a
draft still running. Won, lost and withdrawn requests cannot be changed. Audit: `CHAT_QUOTE_READING_EDITED`,
`CHAT_QUOTE_DRAWING_APPROVED`, `CHAT_QUOTE_DRAWING_REOPENED`.

## Routing and price, automatic send (steps 4–5)

When the drawing is approved the AI drafts the routing in the background (same planner as Engineering; Routing card:
*Drafting…*; quiet for 15 minutes = failed → **Re-plan**, optionally with instructions). Each step goes on the
cheapest machine of its type that can take the stock (a type without machines is priced at its type rate). Tools cost
price ÷ life and inserts price ÷ edges ÷ pieces per edge (the rule of `sales/toolLineCost`), from the shop's tool and
insert masters, else from the built-in Indian 2026 market list (`marketPrices.ts`, badge **Market price**) — nothing
blocks. Material = full input weight × ₹/kg (the shop's raw material of that grade, else market); scrap is never
subtracted. The engineer can change machines, times, tools, weight and prices (**Typed**); prices are shown and
returned only with `costing.view` (also inside the request: `requestForViewer`). **Approve routing** writes the
material and steps onto the quote part (tool cost in each step's other cost with a note; margin, charges, GST and notes
stay) and **sends the quotation by itself** when the price is there, nothing is unpriced, CellMate is connected and no
question is waiting (NEED_INFO); otherwise the card lists why not. **Re-open routing** undoes the approval; approving
again after a send sends the next revision. Existing Quick Quotes price exactly as before (tested). Audit:
`CHAT_QUOTE_ROUTING_EDITED`, `CHAT_QUOTE_ROUTING_APPROVED`, `CHAT_QUOTE_ROUTING_REOPENED`.

## Ask in chat (step 3)

On a request, **Ask in chat** (`chatquotes.edit`) sends the engineer's question to the requester's Quotations screen
in CellMate. It is kept in `chat_quote_messages` (SHOP) and a `MESSAGE` event goes to the outbox in the same
transaction. The request goes to `NEED_INFO` and remembers where it was (`status_before_question`; only from RECEIVED /
IN_PROGRESS / QUOTED; a second question keeps the first one's). The requester answers in CellMate: its server sets who
answered and calls the signed `POST /api/v1/chat-link/requests/:id/messages`. The answer is kept once per CellMate
message id and the request goes back to where it was (IN_PROGRESS when unknown). While a question waits on a quoted
request the requester may still mark it won or lost (the question then ends). Won, lost and withdrawn requests take no
new messages. The thread (`chatquotes.view`) refreshes every 30 s while a question waits; the CellMate view carries
`messages` (the newest 100, oldest first, never costs). Audit: `CHAT_QUOTE_QUESTION`, `CHAT_QUOTE_ANSWER` (MES);
`quote.reply` without the text (CellMate).

## Convert to item (step 6)

On a request the requester marked **Won**, **Convert to item** (`chatquotes.edit` + `items.edit`, the same right as
Sales → Quote items) makes the customer, the item and a draft routing from the quote part exactly like Quote items
(`convertQuickQuote`, which refuses a second convert). Then, each on its own and never undoing the item:

- the requester's 2D drawing and 3D model are **copied** (the request keeps its files) as the item's drawing — revision
  as read from the drawing, else A; drawing number as read, else part no, quote part numbers, request number. If that
  drawing number already exists nothing is attached and a note says so;
- the dimensions the engineer approved go on that revision (only when the reading is APPROVED);
- plan tools found in the tool master by code go on the routing steps (matched by name, else by position). Tools
  without a master code are **never created**: they are listed for the toolroom to add.

The request stays read-only and shows the item. Audit `CHAT_QUOTE_CONVERTED`.

## Billing (step 7)

Pay as you use, no limits. Each quote request carries its own bill: its AI calls (`ai_usage` rows with ref
`chat_quote:<id>`, metered like all AI: provider cost × the model adjust % × the company adjust %) plus the quotation
fee. The fee is charged once, when the request's first quotation (Rev 0) is sent, inside the send's transaction;
revisions are free. The amount is the platform setting `chat_quote_fee_inr` (default ₹99, Super admin → AI billing) at
that moment, kept in `chat_quote_charges` so a later change never alters an old bill; fee 0 charges nothing. The request
page shows a **Cost** card (AI by step, fee, total; `GET /chat-quotes/requests/:id/cost`); `GET
/chat-quotes/billing?month=` gives the company's month. Super admin → AI billing shows per company per month the
quotations charged, fees and chat-quote AI — already part of "Billed", never counted twice — and **Total to bill** =
AI billed + fees. Bills go out by hand monthly; the one-time ₹4,999 setup is billed by hand and not recorded. Audit:
`CHAT_QUOTE_FEE_CHANGED`.

## Health and cleanup (step 8)

Admin → CellMate → **Connection health** (`chatquotes.connect`; `GET /chat-quotes/link/health`) shows what waits to go
to CellMate, what fails (last error, next try), the last delivery, requests whose files never arrived, and readings or
routings running over 15 minutes, with **Retry now** (`POST /chat-quotes/link/retry`). Every day (first run 5 minutes
after start) the files of lost or withdrawn requests unchanged for 180 days are deleted — only inside
`chat-quotes/<request id>/`, re-checked under a row lock. The request stays, `files_removed_at` is set and the storage
counter goes down. Audit `CHAT_QUOTE_FILES_REMOVED`.

## Tables

`chat_links` (one not REVOKED at a time), `chat_quote_requests` (CQ-26-00001, unique per link + CellMate id),
`chat_quote_files`, `chat_quote_uploads` (upload tickets), `chat_quote_events` (outbox to CellMate, retried), `chat_quote_messages`,
`chat_quote_charges` (quotation fee, once per request). `chat_quote_requests` also holds the steps' work as jsonb
(`reading`, `geometry`, `plan`; shapes in `modules/chatQuotes/types.ts`) with their status and approvals;
`ai_usage.ref` ties AI calls to a request. Nothing is written to items, drawings or routings until a quote is
converted.
