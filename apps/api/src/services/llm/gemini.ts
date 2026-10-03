/**
 * Google Gemini adapter (plain fetch, generateContent REST API).
 * Structured output: responseJsonSchema (full JSON schema) → responseSchema (OpenAPI subset, converted) →
 * JSON mime type with the schema in the prompt.
 */
import { AppError } from '@/middleware/errorHandler'
import { postJson, rejects, retryText, schemaInstruction, parseJsonText, toAppError } from './http'
import type { ImageProfile, LlmProvider, LlmRequest, LlmResponse } from './types'

// Gemini tiles images internally into 768 px squares; inline data is limited to ~20 MB per request
export const GEMINI_PROFILE: ImageProfile = {
  overviewEdge: 1536, tileEdge: 768, maxTilesPerPage: 16, maxImages: 100,
  maxImageBytes: 7_000_000, maxTotalBytes: 14_000_000,
}

type GeminiMode = 'json_schema' | 'openapi' | 'text'

/** JSON schema → Gemini's OpenAPI-style responseSchema: anyOf [X, null] → X + nullable, no additionalProperties */
export function toOpenApiSchema(s: any): any {
  if (!s || typeof s !== 'object') return s
  if (Array.isArray(s.anyOf)) {
    const nonNull = s.anyOf.filter((x: any) => x?.type !== 'null')
    const base = toOpenApiSchema(nonNull[0] ?? { type: 'string' })
    return nonNull.length < s.anyOf.length ? { ...base, nullable: true } : base
  }
  const out: any = {}
  if (s.type) out.type = String(s.type).toUpperCase()
  if (s.enum) out.enum = s.enum
  if (s.description) out.description = s.description
  if (s.properties) {
    out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toOpenApiSchema(v)]))
    out.required = s.required ?? Object.keys(s.properties)
    out.propertyOrdering = Object.keys(s.properties)
  }
  if (s.items) out.items = toOpenApiSchema(s.items)
  return out
}

export function geminiProvider(model: string): LlmProvider {
  const base = (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '')
  const url = `${base}/models/${encodeURIComponent(model)}:generateContent`
  const headers = { 'x-goog-api-key': process.env.GEMINI_API_KEY ?? '' }
  let mode: GeminiMode = 'json_schema'
  let sendTemperature = true

  async function call(req: LlmRequest, m: GeminiMode): Promise<LlmResponse> {
    const started = Date.now()
    const parts: any[] = []
    for (const img of req.images) {
      parts.push({ text: img.label })
      parts.push({ inline_data: { mime_type: img.mediaType, data: img.data } })
    }
    parts.push({ text: req.text })
    const contents: any[] = [{ role: 'user', parts }]
    if (req.retry) {
      contents.push({ role: 'model', parts: [{ text: req.retry.previous || '(no answer)' }] })
      contents.push({ role: 'user', parts: [{ text: retryText(req) }] })
    }
    const temperature = sendTemperature ? 0 : null
    const body = {
      systemInstruction: { parts: [{ text: m === 'text' ? req.system + schemaInstruction(req) : req.system }] },
      contents,
      generationConfig: {
        ...(temperature !== null ? { temperature } : {}),
        maxOutputTokens: req.maxOutputTokens,
        responseMimeType: 'application/json',
        ...(m === 'json_schema' ? { responseJsonSchema: req.schema } : m === 'openapi' ? { responseSchema: toOpenApiSchema(req.schema) } : {}),
      },
    }

    const data = await postJson('gemini', url, headers, body)
    if (data.promptFeedback?.blockReason) throw new AppError(`Gemini declined the ${req.task} request (${data.promptFeedback.blockReason}).`, 422)
    const cand = data.candidates?.[0]
    if (cand?.finishReason === 'MAX_TOKENS') throw new AppError(`Gemini's ${req.task} answer was cut off at ${req.maxOutputTokens} tokens. Raise LLM_MAX_OUTPUT_TOKENS.`, 502)
    if (['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII'].includes(cand?.finishReason)) {
      throw new AppError(`Gemini declined the ${req.task} request (${cand.finishReason}).`, 422)
    }
    // Thinking models return their thoughts as parts marked thought: true
    const text: string = (cand?.content?.parts ?? []).filter((p: any) => !p.thought && typeof p.text === 'string').map((p: any) => p.text).join('')
    const usage = data.usageMetadata ?? {}
    const info = {
      provider: 'gemini' as const, model: data.modelVersion ?? model, mode: m === 'text' ? 'text' as const : 'native' as const, temperature,
      inputTokens: usage.promptTokenCount ?? null,
      outputTokens: usage.candidatesTokenCount != null ? usage.candidatesTokenCount + (usage.thoughtsTokenCount ?? 0) : null,
      ms: Date.now() - started,
    }
    console.log(`[llm:gemini] ${req.task}: ${info.inputTokens ?? '?'} in / ${info.outputTokens ?? '?'} out tokens (${info.model}, ${m})`)
    return { json: parseJsonText(text), text, info }
  }

  return {
    name: 'gemini',
    model,
    profile: GEMINI_PROFILE,
    async extract(req) {
      for (;;) {
        try {
          return await call(req, mode)
        } catch (err) {
          if (sendTemperature && rejects(err, 'temperature')) { sendTemperature = false; continue }
          if (mode === 'json_schema' && rejects(err, 'responseJsonSchema', 'response_json_schema')) { mode = 'openapi'; continue }
          if (mode === 'openapi' && rejects(err, 'responseSchema', 'response_schema', 'schema')) { mode = 'text'; continue }
          throw toAppError(err, 'gemini', model, 'GEMINI_API_KEY')
        }
      }
    },
  }
}
