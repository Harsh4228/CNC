/**
 * Anthropic Claude adapter (installed SDK).
 * Structured output: native JSON-schema output (output_config.format) → forced tool use with the schema as
 * input_schema → plain "JSON only" text, stepping down when the model rejects a mode.
 * Temperature: Claude rejects a temperature with thinking on, so with LLM_CLAUDE_THINKING=on (default, more
 * accurate on dense drawings) none is sent; with =off the call runs at temperature 0.
 */
import { recordAiUsage } from '../aiMetering'
import Anthropic from '@anthropic-ai/sdk'
import { AppError } from '@/middleware/errorHandler'
import { parseJsonText, retryText, schemaInstruction } from './http'
import type { ImageProfile, LlmProvider, LlmRequest, LlmResponse, OutputMode } from './types'

/** Per-request timeout of the Anthropic client (the SDK default, made explicit) */
const AI_REQUEST_TIMEOUT_MS = 10 * 60 * 1000

// Claude reads an image at up to ~1.15 MP (≈1072 px square, 1568 px long edge) without downscaling;
// API limits: 100 images, 5 MB base64 per image, 32 MB per request
export const CLAUDE_PROFILE: ImageProfile = {
  overviewEdge: 1568, tileEdge: 1072, maxTilesPerPage: 16, maxImages: 100,
  maxImageBytes: 3_700_000, maxTotalBytes: 20_000_000,
}

// Models that support the server-side refusal fallback (same as ai.service.ts)
const FALLBACK_MODELS = new Set(['claude-opus-5', 'claude-fable-5-1'])

const badRequest = (err: unknown, ...words: string[]) =>
  err instanceof Anthropic.BadRequestError && words.some(w => err.message.toLowerCase().includes(w))

function toAppError(err: unknown, model: string): Error {
  if (err instanceof AppError) return err
  if (err instanceof Anthropic.AuthenticationError) return new AppError('Anthropic rejected the API key. Check ANTHROPIC_API_KEY in apps/api/.env.', 502)
  if (err instanceof Anthropic.PermissionDeniedError) return new AppError(`The Anthropic key has no access to ${model}. Set LLM_MODEL / ANTHROPIC_MODEL to a model your key can use.`, 502)
  if (err instanceof Anthropic.NotFoundError) return new AppError(`Claude model "${model}" was not found. Check LLM_MODEL / ANTHROPIC_MODEL.`, 502)
  if (err instanceof Anthropic.RateLimitError) return new AppError('Anthropic rate limit reached. Wait a minute and try again.', 429)
  if (err instanceof Anthropic.BadRequestError && /credit balance/i.test(err.message)) return new AppError('The Anthropic account has no credits left.', 402)
  if (err instanceof Anthropic.BadRequestError) return new AppError(`Claude could not process the request: ${err.message}`, 400)
  if (err instanceof Anthropic.APIError) return new AppError(`Anthropic service error (${err.status ?? 'network'}). Please retry.`, 502)
  return err instanceof Error ? err : new Error(String(err))
}

export function claudeProvider(model: string): LlmProvider {
  // Explicit bounds: each request (up to the first streamed bytes) gives up after 10 min, retried at most twice
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: AI_REQUEST_TIMEOUT_MS, maxRetries: 2 })
  const thinking = (process.env.LLM_CLAUDE_THINKING ?? 'on').toLowerCase() !== 'off'
  // The first mode that worked is kept for later calls of this provider
  let mode: OutputMode = 'native'
  let sendTemperature = true

  async function call(req: LlmRequest, m: OutputMode): Promise<LlmResponse> {
    const started = Date.now()
    const content: any[] = []
    for (const img of req.images) {
      content.push({ type: 'text', text: img.label })
      content.push({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } })
    }
    content.push({ type: 'text', text: req.text })
    const messages: any[] = [{ role: 'user', content }]
    if (req.retry) {
      messages.push({ role: 'assistant', content: req.retry.previous || '(no answer)' })
      messages.push({ role: 'user', content: retryText(req) })
    }

    const useThinking = thinking && m === 'native'
    const temperature = !useThinking && sendTemperature ? 0 : null
    const params: Record<string, any> = {
      model,
      max_tokens: req.maxOutputTokens,
      system: m === 'text' ? req.system + schemaInstruction(req) : req.system,
      messages,
      ...(temperature !== null ? { temperature } : {}),
      ...(FALLBACK_MODELS.has(model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
    }
    if (m === 'native') {
      params.output_config = { ...(useThinking ? { effort: 'high' } : {}), format: { type: 'json_schema', schema: req.schema } }
      if (useThinking) params.thinking = { type: 'adaptive' }
    } else if (m === 'tool') {
      params.tools = [{ name: req.schemaName, description: `Return the ${req.task} result`, input_schema: req.schema }]
      params.tool_choice = { type: 'tool', name: req.schemaName }
    }

    const message: any = await client.beta.messages.stream(params as any).finalMessage()
    // Billed whatever the outcome (a declined or cut-off answer was still paid for)
    await recordAiUsage({
      task: req.task, provider: 'claude', model: message.model ?? model,
      usage: { inputTokens: message.usage?.input_tokens ?? 0, outputTokens: message.usage?.output_tokens ?? 0,
        cacheReadTokens: message.usage?.cache_read_input_tokens ?? 0, cacheWriteTokens: message.usage?.cache_creation_input_tokens ?? 0 },
    })
    if (message.stop_reason === 'refusal') throw new AppError(`Claude declined the ${req.task} request.`, 422)
    if (message.stop_reason === 'max_tokens') throw new AppError(`Claude's ${req.task} answer was cut off at ${req.maxOutputTokens} tokens. Raise LLM_MAX_OUTPUT_TOKENS.`, 502)

    let json: unknown
    let text: string
    if (m === 'tool') {
      const use = message.content.find((b: any) => b.type === 'tool_use')
      json = use?.input ?? null
      text = JSON.stringify(json)
    } else {
      text = message.content.flatMap((b: any) => (b.type === 'text' ? [b.text] : [])).join('')
      json = parseJsonText(text)
    }
    const info = {
      provider: 'claude' as const, model: message.model ?? model, mode: m, temperature,
      inputTokens: message.usage?.input_tokens ?? null, outputTokens: message.usage?.output_tokens ?? null, ms: Date.now() - started,
    }
    console.log(`[llm:claude] ${req.task}: ${info.inputTokens ?? '?'} in / ${info.outputTokens ?? '?'} out tokens (${info.model}, ${m})`)
    return { json, text, info }
  }

  return {
    name: 'claude',
    model,
    profile: CLAUDE_PROFILE,
    async extract(req) {
      for (;;) {
        try {
          return await call(req, mode)
        } catch (err) {
          if (sendTemperature && badRequest(err, 'temperature')) { sendTemperature = false; continue }
          if (mode === 'native' && badRequest(err, 'output_config', 'json_schema', 'structured output')) { mode = 'tool'; continue }
          if (mode === 'tool' && badRequest(err, 'tool')) { mode = 'text'; continue }
          throw toAppError(err, model)
        }
      }
    },
  }
}
