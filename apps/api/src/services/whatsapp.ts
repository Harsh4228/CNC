// WhatsApp alerts (module "whatsapp") through Meta's WhatsApp Cloud API. Who sends:
// - SpindleIQ's shared number (Super admin → Platform settings → WhatsApp; else WHATSAPP_TOKEN /
//   WHATSAPP_PHONE_NUMBER_ID from the environment), or
// - the company's own WhatsApp Business number (Admin → Settings → WhatsApp → "Our own number").
// Business-started messages must use templates approved in Meta Business Manager on that sender's account — their
// names and texts are in docs/whatsapp.md; the platform or a company can rename them and pick the language.
// Tokens are stored only encrypted (services/secretBox.ts) and never leave the server.
//
// - Each company chooses which alerts go out and to which numbers (system_configs WHATSAPP_SETTINGS). Nothing is
//   sent when the module is off or the alert is not ticked.
// - Every message is logged (whatsapp_messages); `dedupeKey` makes an alert go once per number.
// - Sending never throws into the action that caused it (a breakdown is saved whether or not WhatsApp answers) and
//   gives up after 10 s.
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { env } from '@/config/env'
import { systemConfigs, whatsappMessages } from '@/db/schema'
import { maybeTenant } from '@/platform/context'
import { platformDb } from '@/platform/db'
import { platformSettings } from '@/platform/schema'
import { openSecret } from './secretBox'

export const WHATSAPP_EVENTS = ['breakdown', 'dispatch', 'paymentReminder', 'dailySummary'] as const
export type WhatsAppEvent = typeof WHATSAPP_EVENTS[number]

/** Built-in template name per alert, and what its {{1}}, {{2}}… stand for (docs/whatsapp.md) */
export const TEMPLATES: Record<WhatsAppEvent, { name: string; params: string[] }> = {
  breakdown: { name: 'spindleiq_breakdown', params: ['company', 'machine', 'reported at', 'job / ticket'] },
  dispatch: { name: 'spindleiq_dispatch', params: ['customer', 'company', 'dispatch note', 'items', 'vehicle'] },
  paymentReminder: { name: 'spindleiq_payment_reminder', params: ['customer', 'company', 'invoice', 'amount due', 'due date'] },
  dailySummary: { name: 'spindleiq_daily_summary', params: ['company', 'date', 'good pieces', 'rejected pieces', 'dispatches', 'open breakdowns', 'overdue amount'] },
}

export interface WhatsAppSettings {
  enabled: boolean
  events: Record<WhatsAppEvent, boolean>
  ownerPhones: string[]
  maintenancePhones: string[]
  /** Days after the due date before the first payment reminder (then once a week) */
  reminderAfterDays: number
  /** Hour of the day (company clock) the daily summary goes out */
  summaryHour: number
  /** PLATFORM = SpindleIQ's shared number; OWN = the company's WhatsApp Business account */
  sender: 'PLATFORM' | 'OWN'
  ownPhoneNumberId: string | null
  /** Encrypted (secretBox); never sent to the browser */
  ownTokenSealed: string | null
  /** Template names on the sender's account, per alert (blank = the platform's / built-in name) */
  templates: Partial<Record<WhatsAppEvent, string>>
  /** Template language code, e.g. en, en_US, hi, gu (blank = the platform's) */
  language: string | null
}

export const DEFAULT_SETTINGS: WhatsAppSettings = {
  enabled: false,
  events: { breakdown: true, dispatch: true, paymentReminder: false, dailySummary: true },
  ownerPhones: [],
  maintenancePhones: [],
  reminderAfterDays: 3,
  summaryHour: 19,
  sender: 'PLATFORM',
  ownPhoneNumberId: null,
  ownTokenSealed: null,
  templates: {},
  language: null,
}

const SETTINGS_KEY = 'WHATSAPP_SETTINGS'

/** Indian mobile in any common way of writing it → 91XXXXXXXXXX; null when it is not a mobile number */
export const normalizePhone = (raw: string | null | undefined): string | null => {
  // Trunk prefix 0 (and 0091 / 091) first, then the country code
  const digits = (raw ?? '').replace(/\D/g, '').replace(/^0+/, '')
  const ten = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits
  return /^[6-9]\d{9}$/.test(ten) ? `91${ten}` : null
}

export const whatsappModuleOn = () => !!maybeTenant()?.modules.has('whatsapp')

export const loadWhatsAppSettings = async (): Promise<WhatsAppSettings> => {
  const [row] = await db.select({ v: systemConfigs.configValue }).from(systemConfigs).where(eq(systemConfigs.configKey, SETTINGS_KEY)).limit(1)
  if (!row?.v) return DEFAULT_SETTINGS
  try {
    const s = JSON.parse(row.v) as Partial<WhatsAppSettings>
    return { ...DEFAULT_SETTINGS, ...s, events: { ...DEFAULT_SETTINGS.events, ...(s.events ?? {}) }, templates: { ...(s.templates ?? {}) } }
  } catch { return DEFAULT_SETTINGS }
}
export { SETTINGS_KEY as WHATSAPP_SETTINGS_KEY }

// ── Who sends ────────────────────────────────────────────────────────────────

/** The platform's shared sender (Super admin → Platform settings → WhatsApp) */
export interface PlatformSender {
  phoneNumberId: string | null
  tokenSealed: string | null
  apiVersion: string | null
  language: string | null
  templates: Partial<Record<WhatsAppEvent, string>>
}
export const PLATFORM_SENDER_KEY = 'whatsapp-sender'
const NO_PLATFORM_SENDER: PlatformSender = { phoneNumberId: null, tokenSealed: null, apiVersion: null, language: null, templates: {} }

export const loadPlatformSender = async (): Promise<PlatformSender> => {
  try {
    const [row] = await platformDb.select({ value: platformSettings.value }).from(platformSettings).where(eq(platformSettings.key, PLATFORM_SENDER_KEY)).limit(1)
    return { ...NO_PLATFORM_SENDER, ...((row?.value ?? {}) as Partial<PlatformSender>) }
  } catch (err) {
    console.error('[whatsapp] platform sender not read:', (err as Error).message)
    return NO_PLATFORM_SENDER
  }
}

export interface Sender {
  token: string
  phoneNumberId: string
  apiVersion: string
  language: string
  templates: Record<WhatsAppEvent, string>
  own: boolean
}

/** Who sends for the current company, or null when nobody is set up (messages are then logged as not sent) */
export const resolveSender = async (s?: WhatsAppSettings): Promise<Sender | null> => {
  const settings = s ?? await loadWhatsAppSettings()
  const platform = await loadPlatformSender()
  const templates = Object.fromEntries(WHATSAPP_EVENTS.map(e => [e, settings.templates[e] || platform.templates[e] || TEMPLATES[e].name])) as Record<WhatsAppEvent, string>
  const apiVersion = platform.apiVersion || env.WHATSAPP_API_VERSION
  const language = settings.language || platform.language || env.WHATSAPP_TEMPLATE_LANGUAGE
  if (settings.sender === 'OWN') {
    const token = openSecret(settings.ownTokenSealed)
    return token && settings.ownPhoneNumberId ? { token, phoneNumberId: settings.ownPhoneNumberId, apiVersion, language, templates, own: true } : null
  }
  const token = openSecret(platform.tokenSealed) ?? env.WHATSAPP_TOKEN ?? null
  const phoneNumberId = platform.phoneNumberId ?? env.WHATSAPP_PHONE_NUMBER_ID ?? null
  return token && phoneNumberId ? { token, phoneNumberId, apiVersion, language, templates, own: false } : null
}

/** Is any sender set up for the current company (never says which keys) */
export const whatsappConfigured = async () => !!(await resolveSender())

// ── Sending ──────────────────────────────────────────────────────────────────

/** Template message body for the Cloud API */
export const templateBody = (to: string, template: string, params: string[], language: string) => ({
  messaging_product: 'whatsapp',
  to,
  type: 'template',
  template: {
    name: template,
    language: { code: language },
    ...(params.length ? { components: [{ type: 'body', parameters: params.map(text => ({ type: 'text', text: text.slice(0, 1000) || '-' })) }] } : {}),
  },
})

/** One POST to the Cloud API with the sender's keys; the message id or a plain error */
const post = async (sender: Sender, body: unknown): Promise<{ ok: true; id: string | null } | { ok: false; error: string }> => {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 10_000)
  try {
    const r = await fetch(`https://graph.facebook.com/${encodeURIComponent(sender.apiVersion)}/${encodeURIComponent(sender.phoneNumberId)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sender.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    })
    const json = await r.json().catch(() => ({})) as { messages?: { id?: string }[]; error?: { message?: string; code?: number } }
    if (!r.ok) return { ok: false, error: `WhatsApp refused (${json.error?.code ?? r.status}): ${json.error?.message ?? r.statusText}`.slice(0, 500) }
    return { ok: true, id: json.messages?.[0]?.id ?? null }
  } catch (err) {
    return { ok: false, error: (err as Error).name === 'AbortError' ? 'WhatsApp did not answer within 10 s' : `Could not reach WhatsApp: ${(err as Error).message}`.slice(0, 500) }
  } finally { clearTimeout(timer) }
}

export interface SendRequest {
  event: WhatsAppEvent | 'test'
  phones: (string | null | undefined)[]
  params: string[]
  /** Same key → sent only once per number (the number is added to the key) */
  dedupeKey: string
  /** Test messages use Meta's built-in hello_world template */
  template?: string
}

/** Sends one alert to each number, once. Checks the module and the company's settings first. Never throws. */
export const sendWhatsApp = async (req: SendRequest) => {
  const out: { phone: string; status: string; error?: string }[] = []
  try {
    if (!whatsappModuleOn()) return out
    const settings = await loadWhatsAppSettings()
    if (req.event !== 'test' && (!settings.enabled || !settings.events[req.event])) return out
    const sender = await resolveSender(settings)
    const test = req.event === 'test'
    const template = req.template ?? (test ? 'hello_world' : sender?.templates[req.event as WhatsAppEvent] ?? TEMPLATES[req.event as WhatsAppEvent].name)
    const notReady = settings.sender === 'OWN'
      ? 'Your own WhatsApp number is not fully set up (Admin → Settings → WhatsApp)'
      : 'WhatsApp is not set up on the server'
    const phones = [...new Set(req.phones.map(normalizePhone).filter((p): p is string => !!p))]
    for (const phone of phones) {
      const dedupeKey = `${req.dedupeKey}|${phone}`.slice(0, 200)
      const [row] = await db.insert(whatsappMessages).values({
        event: req.event, toPhone: phone, template, params: req.params, dedupeKey,
        status: sender ? 'QUEUED' : 'SKIPPED', error: sender ? null : notReady,
      }).onConflictDoNothing({ target: whatsappMessages.dedupeKey }).returning({ id: whatsappMessages.id })
      if (!row) continue                       // already sent this alert to this number
      if (!sender) { out.push({ phone, status: 'SKIPPED', error: notReady }); continue }
      // Meta's built-in hello_world exists only in en_US and takes no parameters
      const sent = await post(sender, templateBody(phone, template, template === 'hello_world' ? [] : req.params, template === 'hello_world' ? 'en_US' : sender.language))
      await db.update(whatsappMessages).set(sent.ok
        ? { status: 'SENT', providerMessageId: sent.id, sentAt: new Date() }
        : { status: 'FAILED', error: sent.error }).where(eq(whatsappMessages.id, row.id))
      out.push(sent.ok ? { phone, status: 'SENT' } : { phone, status: 'FAILED', error: sent.error })
    }
  } catch (err) {
    console.error('[whatsapp] sending failed:', err)
  }
  return out
}

/** Fire and forget from a request: the answer to the user does not wait for WhatsApp */
export const queueWhatsApp = (req: SendRequest) => { void sendWhatsApp(req) }
