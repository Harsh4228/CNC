import { z } from 'zod'

const envSchema = z.object({
  /** The PLATFORM database (companies, super admins). Each company has its own database on the same server. */
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  /** Optional: the server holding the company databases, if not the platform's (the database name is replaced) */
  TENANT_DATABASE_URL: z.string().optional(),
  /** Pool size PER COMPANY database (opened on first use, closed after 15 min idle). Keep companies × this below
   *  the server's connection limit. */
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(5),
  PLATFORM_DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(5),
  /** Public address of the web app (links in e-mails, super admin panel), e.g. https://mes.example.com */
  APP_URL: z.string().default('http://localhost:3000'),
  /** Companies open the app at <company code>.<APP_BASE_DOMAIN> (e.g. acme.mes.example.com). Unset = only the
   *  company code typed at sign-in picks the company. */
  APP_BASE_DOMAIN: z.string().optional(),
  // Outgoing mail (sign-up received / approved / rejected). Unset SMTP_HOST = e-mails are only logged.
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  EMAIL_FROM: z.string().default('CNC MES <noreply@localhost>'),
  /** Super admins are told about new company sign-ups at this address (comma separated) */
  PLATFORM_NOTIFY_EMAIL: z.string().optional(),
  // CA certificate of a hosted Postgres (e.g. certs/aiven-ca.pem) — see config/dbSsl.ts
  DATABASE_CA_CERT: z.string().optional(),
  // "off" = the database is on a private network with no public port (e.g. the cnc-db container in
  // deploy/docker-compose.yml), so no TLS / CA certificate is expected even in production
  DATABASE_SSL: z.enum(['verify', 'off']).default('verify'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  // Master key for integration keys stored encrypted in the database (services/secretBox.ts): 32 bytes as hex or
  // base64 (openssl rand -hex 32). Required in production; never change it once keys are stored.
  SECRETS_KEY: z.string().optional(),
  // No longer used (refresh tokens are opaque session tokens now) — optional so existing .env files still load
  JWT_REFRESH_SECRET: z.string().optional(),
  JWT_REFRESH_EXPIRES_IN: z.string().optional(),
  // Access token: short, kept in browser memory only and renewed silently from the session cookie
  JWT_EXPIRES_IN: z.string().default('15m'),
  // Sessions (modules/auth/session.service.ts): signed out after this long without using the app …
  SESSION_IDLE_TIMEOUT: z.string().default('7d'),
  // … on a shared shop-floor PC / tablet (ticked at sign-in) after this long without anyone touching it …
  SESSION_SHARED_IDLE_TIMEOUT: z.string().default('30m'),
  // … and in any case this long after signing in
  SESSION_MAX_AGE: z.string().default('30d'),
  // Session cookie: SameSite=strict works when the web app and API share a site (same domain / subdomains, or
  // localhost:3000 + localhost:4000); use "none" only when they are on different domains (needs HTTPS).
  AUTH_COOKIE_SAMESITE: z.enum(['strict', 'lax', 'none']).default('strict'),
  // HTTPS-only cookie: on in production unless set
  AUTH_COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  // Customer portal token (no session / refresh): valid this long
  PORTAL_TOKEN_EXPIRES_IN: z.string().default('8h'),
  // A number (PORT=abc used to become NaN and the server listened on a random port)
  PORT: z.coerce.number().int().positive().max(65535).default(4000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  // Behind a reverse proxy / load balancer: Express "trust proxy" (e.g. 1 = one proxy hop, or "loopback").
  // Unset = not trusted (as before): req.ip is the direct peer, so the login rate limit counts per proxy.
  TRUST_PROXY: z.string().optional(),
  UPLOAD_DIR: z.string().default('uploads'),
  COMPANY_NAME: z.string().default('CNC Machine Shop Pvt Ltd'),
  COMPANY_GST: z.string().default(''),
  COMPANY_ADDRESS: z.string().default(''),
  // Optional: AI features are disabled (with a clear message) when the key is missing
  // WhatsApp Cloud API (Meta) for the "whatsapp" module: one sender for the whole installation. Unset = messages are
  // logged as SKIPPED. Templates must be approved in Meta Business Manager (docs/whatsapp.md).
  WHATSAPP_TOKEN: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_API_VERSION: z.string().default('v21.0'),
  WHATSAPP_TEMPLATE_LANGUAGE: z.string().default('en'),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().optional(),
  // Temporary Azure gpt-4o test provider (AI_PROVIDER=azure)
  AI_PROVIDER: z.string().optional(),
  AZURE_AI_RESOURCE: z.string().optional(),
  AZURE_AI_KEY: z.string().optional(),
  AZURE_AI_DEPLOYMENT: z.string().optional(),
  // Drawing extraction pipeline v2 (see services/llm/config.ts and services/drawingPipeline/) — all optional
  EXTRACTION_PIPELINE: z.enum(['v1', 'v2']).optional(),
  LLM_PROVIDER: z.string().optional(),
  LLM_MODEL: z.string().optional(),
  LLM_VERIFY_PROVIDER: z.string().optional(),
  LLM_VERIFY_MODEL: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().optional(),
  OPENAI_BASE_URL: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().optional(),
  LLM_RENDER_DPI: z.string().optional(),
  LLM_MAX_PAGES: z.string().optional(),
  LLM_MAX_TILES_PER_PAGE: z.string().optional(),
  LLM_MAX_OUTPUT_TOKENS: z.string().optional(),
  LLM_CLAUDE_THINKING: z.enum(['on', 'off']).optional(),
  LLM_PROMPTS_DIR: z.string().optional(),
  LLM_EXTRACTION_PROMPT: z.string().optional(),
  LLM_VERIFICATION_PROMPT: z.string().optional(),
})

const parsed = envSchema.safeParse(process.env)

if (!parsed.success) {
  console.error('❌ Invalid environment variables:')
  console.error(parsed.error.flatten().fieldErrors)
  process.exit(1)
}

// Signing keys anyone can read in .env.example / tutorials: a token signed with one is forgeable
const PLACEHOLDER_SECRETS = new Set([
  'your-super-secret-jwt-key-change-in-production',
  'your-super-secret-refresh-key-change-in-production',
])
const looksLikePlaceholder = (s: string) =>
  PLACEHOLDER_SECRETS.has(s) || /change[-_ ]?(me|this|in[-_ ]?production)|your[-_ ]?(super[-_ ]?)?secret/i.test(s)

const isLocalDb = (url: string) => {
  try {
    return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(url).hostname)
  } catch { return false }
}

{
  const problems: string[] = []
  const warnings: string[] = []
  if (looksLikePlaceholder(parsed.data.JWT_SECRET)) {
    const msg = 'JWT_SECRET is the example placeholder — generate a random one (e.g. `openssl rand -base64 48`)'
    if (parsed.data.NODE_ENV === 'production') problems.push(msg)
    else warnings.push(msg)
  }
  // A hosted database must be reached over verified TLS in production (config/dbSsl.ts)
  if (parsed.data.DATABASE_SSL !== 'off' && !parsed.data.DATABASE_CA_CERT && !isLocalDb(parsed.data.DATABASE_URL)) {
    const msg = 'DATABASE_CA_CERT is not set — the database server certificate is not verified'
    if (parsed.data.NODE_ENV === 'production') problems.push(msg)
    else warnings.push(msg)
  }
  // Local development keeps working with the example file; it only gets a loud reminder
  for (const w of warnings) console.warn(`⚠️  ${w}`)
  if (problems.length) {
    console.error('❌ Invalid environment variables for production:')
    for (const p of problems) console.error(`  - ${p}`)
    process.exit(1)
  }
}

export const env = parsed.data
export type Env = typeof env
