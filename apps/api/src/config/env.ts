import { z } from 'zod'

const envSchema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('15m'),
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
})

const parsed = envSchema.safeParse(process.env)

if (!parsed.success) {
  console.error('❌ Invalid environment variables:')
  console.error(parsed.error.flatten().fieldErrors)
  process.exit(1)
}

export const env = parsed.data
export type Env = typeof env
