# WhatsApp alerts

Companies with the **WhatsApp alerts** module (switched on per company by the super admin; off by default because
WhatsApp charges per conversation) can send four alerts. Each company chooses which ones and to whom in
**Admin → Settings → WhatsApp**.

| Alert | Goes to | When |
|---|---|---|
| Breakdown | Maintenance numbers (else the owners) | A machine breakdown is reported (tablet or job card) |
| Dispatch | The customer's phone (customer master) | A dispatch note is dispatched |
| Payment reminder | The customer's phone | From *N* days after the due date, at most once a week per invoice |
| Daily summary | Owner numbers | Once a day after the chosen hour (plant clock) |

Every message is logged (`whatsapp_messages`) and each alert goes **once** per number (`dedupe_key`). Sending never
holds up or fails the action that caused it, and gives up after 10 seconds. Code: `apps/api/src/services/whatsapp.ts`
(sending, settings) and `apps/api/src/services/whatsappAlerts.ts` (the alerts and the 15-minute job).

## Server set-up (once, by SpindleIQ)

One WhatsApp Business sender serves every company. In Meta Business Manager → WhatsApp → API setup create a
permanent token and note the phone number ID, then set in `deploy/.env` (and `apps/api/.env` for development):

```
WHATSAPP_TOKEN=…                 # permanent system-user token
WHATSAPP_PHONE_NUMBER_ID=…       # the sender's phone number ID
WHATSAPP_API_VERSION=v21.0
WHATSAPP_TEMPLATE_LANGUAGE=en
```

Without them messages are logged as `SKIPPED` and nothing is sent. The test button uses Meta's built-in
`hello_world` template.

## Templates to create and get approved (category: Utility, language: English)

The names and the order of the `{{n}}` parameters must be exactly these.

**spindleiq_breakdown**
> {{1}}: machine breakdown on {{2}} at {{3}} ({{4}}). Please attend.

**spindleiq_dispatch**
> Dear {{1}}, your material from {{2}} has been dispatched on {{3}}: {{4}}, vehicle {{5}}.

**spindleiq_payment_reminder**
> Dear {{1}}, this is a reminder from {{2}}: invoice {{3}} of {{4}} was due on {{5}}. Please arrange the payment. Ignore if already paid.

**spindleiq_daily_summary**
> {{1}} — {{2}}: {{3}} good pieces, {{4}} rejected, {{5}} dispatches, {{6}} machines down, {{7}} overdue from customers.
