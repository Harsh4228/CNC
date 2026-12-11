/**
 * AI Service — powered by Claude (Anthropic).
 *
 * The three steps of the drawing → process → machine flow:
 *   1. extractDrawing   — reads the drawing itself (PDF / image, vision) → title block, part summary, every dimension
 *   2. planProcess      — drawing + dimensions + shop's operations / machines → routing with parameters
 *   3. generateNcCode   — one routing operation + its dimensions + target machine → NC program
 *
 * Every call:
 *   - sends the drawing file itself, not just its text layer (dimensions drawn as geometry, scanned
 *     drawings and raster tables are invisible to text extraction)
 *   - constrains the response with a JSON schema (structured outputs) and re-validates it with zod
 *   - streams, so long outputs (NC programs) never hit HTTP timeouts
 *
 * The key is read from ANTHROPIC_API_KEY in apps/api/.env — never hard-code it.
 */
// Client, model choice, the schema-constrained JSON call and shared schema pieces.
import { recordAiUsage } from '../aiMetering'
import Anthropic from '@anthropic-ai/sdk'
import * as fs from 'fs'
import * as path from 'path'
import { z } from 'zod'
import { AppError } from '@/middleware/errorHandler'
import { azureChatJson, azureDeployment, isAzureConfigured } from '../azureOpenAi'
import { aiModuleOn } from '@/platform/aiModule'

/** Per-request timeout of the Anthropic client (the SDK default, made explicit) */
const AI_REQUEST_TIMEOUT_MS = 10 * 60 * 1000

// AI_PROVIDER=azure switches to the temporary Azure gpt-4o test provider; anything else (default) = Claude
export const USE_AZURE = (process.env.AI_PROVIDER || '').toLowerCase() === 'azure'
const CLAUDE_MODEL = process.env.ANTHROPIC_MODEL || 'claude-opus-5'
export const AI_MODEL = USE_AZURE ? `azure/${azureDeployment()}` : CLAUDE_MODEL

const FALLBACK_MODELS = new Set(['claude-opus-5', 'claude-fable-5-1'])

// Claude request limit is 32 MB; base64 inflates by 4/3
const MAX_DRAWING_BYTES = 22 * 1024 * 1024

export type ContentBlock = Anthropic.Beta.Messages.BetaContentBlockParam

let _client: Anthropic | null = null

export function isAiConfigured(): boolean {
  // The company must have the AI module (Super admin → Company → Modules); AI calls cost money per use
  if (!aiModuleOn()) return false
  if (USE_AZURE) return isAzureConfigured()
  const key = process.env.ANTHROPIC_API_KEY
  return !!key && !key.startsWith('your-')
}

function getClient(): Anthropic {
  if (!isAiConfigured()) {
    throw new AppError('AI is not available for your company. Ask the MES support team to enable it.', 503)
  }
  // Explicit bounds: each request (up to the first streamed bytes) gives up after 10 min, retried at most twice
  _client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: AI_REQUEST_TIMEOUT_MS, maxRetries: 2 })
  return _client
}

// ── Drawing file → content block ──────────────────────────────────────────────

const IMAGE_TYPES: Record<string, 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
}

export function isAiReadableDrawing(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase()
  return ext === '.pdf' || ext in IMAGE_TYPES
}

export async function drawingBlock(filePath: string): Promise<ContentBlock> {
  const ext = path.extname(filePath).toLowerCase()
  if (!isAiReadableDrawing(filePath)) {
    throw new AppError(`AI can read PDF, PNG, JPG, GIF and WEBP drawings — "${ext}" is not supported. Export the drawing to PDF and upload that.`, 400)
  }
  const buf = await fs.promises.readFile(filePath).catch(() => {
    throw new AppError('Drawing file is missing on the server. Upload the revision again.', 404)
  })
  if (buf.length > MAX_DRAWING_BYTES) {
    throw new AppError(`Drawing file is ${(buf.length / 1048576).toFixed(1)} MB — the AI limit is ${MAX_DRAWING_BYTES / 1048576} MB. Reduce the PDF size and upload again.`, 413)
  }
  const data = buf.toString('base64')
  if (ext === '.pdf') {
    return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
  }
  return { type: 'image', source: { type: 'base64', media_type: IMAGE_TYPES[ext], data } }
}

// ── Core call: stream → schema-constrained JSON → zod ────────────────────────

export async function callJson<T>(opts: {
  task: string
  system: string
  content: ContentBlock[]
  jsonSchema: Record<string, unknown>
  zod: z.ZodType<T>
  maxTokens: number
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
}): Promise<T> {
  if (USE_AZURE) {
    return parseJson(await azureChatJson(opts), opts.task, opts.zod)
  }

  const client = getClient()
  let message: Anthropic.Beta.Messages.BetaMessage
  try {
    const stream = client.beta.messages.stream({
      model: CLAUDE_MODEL,
      max_tokens: opts.maxTokens,
      // If a safety classifier declines, the API re-runs the request on a fallback model
      // (routed by refusal category) inside the same call instead of failing the step.
      ...(FALLBACK_MODELS.has(CLAUDE_MODEL)
        ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
        : {}),
      thinking: { type: 'adaptive' },
      output_config: {
        effort: opts.effort,
        format: { type: 'json_schema', schema: opts.jsonSchema },
      },
      system: opts.system,
      messages: [{ role: 'user', content: opts.content }],
    })
    message = await stream.finalMessage()
  } catch (err) {
    throw toAppError(err, opts.task)
  }
  // Billed whatever the outcome (a declined or cut-off answer was still paid for)
  await recordAiUsage({
    task: opts.task, provider: 'claude', model: message.model ?? CLAUDE_MODEL,
    usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens,
      cacheReadTokens: message.usage.cache_read_input_tokens ?? 0, cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0 },
  })

  if (message.stop_reason === 'refusal') {
    throw new AppError(`AI declined the ${opts.task} request. Review the drawing content and try again.`, 422)
  }
  if (message.stop_reason === 'max_tokens') {
    throw new AppError(`AI output for ${opts.task} was too long and got cut off. Try again, or split the work into smaller steps.`, 502)
  }

  const text = message.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('')
  console.log(`[ai] ${opts.task}: ${message.usage.input_tokens} in / ${message.usage.output_tokens} out tokens (${CLAUDE_MODEL})`)
  return parseJson(text, opts.task, opts.zod)
}

function parseJson<T>(text: string, task: string, schema: z.ZodType<T>): T {
  const opts = { task, zod: schema }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new AppError(`AI returned an unreadable response for ${opts.task}. Please retry.`, 502)
  }
  const parsed = opts.zod.safeParse(json)
  if (!parsed.success) {
    console.error(`[ai] ${opts.task} schema mismatch`, parsed.error.flatten())
    throw new AppError(`AI response for ${opts.task} did not match the expected format. Please retry.`, 502)
  }
  return parsed.data
}

function toAppError(err: unknown, task: string): Error {
  if (err instanceof AppError) return err
  if (err instanceof Anthropic.AuthenticationError) {
    return new AppError('Anthropic API key was rejected. Check ANTHROPIC_API_KEY in apps/api/.env.', 502)
  }
  if (err instanceof Anthropic.PermissionDeniedError) {
    return new AppError(`Anthropic API key has no access to model ${AI_MODEL}. Set ANTHROPIC_MODEL in apps/api/.env to a model your key can use.`, 502)
  }
  if (err instanceof Anthropic.NotFoundError) {
    return new AppError(`AI model "${AI_MODEL}" was not found. Check ANTHROPIC_MODEL in apps/api/.env.`, 502)
  }
  if (err instanceof Anthropic.RateLimitError) {
    return new AppError('AI rate limit reached. Wait a minute and try again.', 429)
  }
  if (err instanceof Anthropic.BadRequestError && /credit balance/i.test(err.message)) {
    return new AppError('The Anthropic account has no credits left. Add credits at console.anthropic.com → Plans & Billing, then retry.', 402)
  }
  if (err instanceof Anthropic.BadRequestError) {
    // Most common cause: an encrypted / corrupt PDF or credit balance too low
    return new AppError(`AI could not process the ${task} request: ${err.message}`, 400)
  }
  if (err instanceof Anthropic.APIError) {
    return new AppError(`AI service error during ${task} (${err.status ?? 'network'}). Please retry.`, 502)
  }
  return err instanceof Error ? err : new Error(String(err))
}

// JSON-schema helpers (structured outputs require additionalProperties:false and every key listed in required)
export const S = {
  str: { type: 'string' },
  nstr: { anyOf: [{ type: 'string' }, { type: 'null' }] },
  num: { type: 'number' },
  nnum: { anyOf: [{ type: 'number' }, { type: 'null' }] },
  int: { type: 'integer' },
  nint: { anyOf: [{ type: 'integer' }, { type: 'null' }] },
  bool: { type: 'boolean' },
  strArr: { type: 'array', items: { type: 'string' } },
  enum: (values: readonly string[]) => ({ type: 'string', enum: [...values] }),
  obj: (properties: Record<string, unknown>) => ({
    type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
  }),
  arr: (items: unknown) => ({ type: 'array', items }),
}
export const nullableStr = z.string().nullable()
export const nullableNum = z.number().nullable()

