import { z } from 'zod'

const envSchema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  // CA certificate of a hosted Postgres (e.g. certs/aiven-ca.pem) — see config/dbSsl.ts
  DATABASE_CA_CERT: z.string().optional(),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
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
  PORT: z.string().default('4000').transform(Number),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  UPLOAD_DIR: z.string().default('uploads'),
  COMPANY_NAME: z.string().default('CNC Machine Shop Pvt Ltd'),
  COMPANY_GST: z.string().default(''),
  COMPANY_ADDRESS: z.string().default(''),
  // Optional: AI features are disabled (with a clear message) when the key is missing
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

export const env = parsed.data
export type Env = typeof env
