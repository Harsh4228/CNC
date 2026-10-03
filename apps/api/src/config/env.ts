import { z } from 'zod'

const envSchema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  // CA certificate of a hosted Postgres (e.g. certs/aiven-ca.pem) — see config/dbSsl.ts
  DATABASE_CA_CERT: z.string().optional(),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  // Access token: short, renewed silently with the refresh token. Refresh token: the sliding session — renewed
  // on every refresh, so a user is signed out only after this long without using the app.
  JWT_EXPIRES_IN: z.string().default('1h'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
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
