/**
 * OpenAI Chat Completions adapter (plain fetch) — also used for Azure AI (same API, other URL / key header).
 * Structured output: response_format json_schema strict → json_object + schema in the prompt → plain text.
 * temperature 0 is sent unless the model rejects it (reasoning models do).
 */
import { AppError } from '@/middleware/errorHandler'
import { postJson, rejects, retryText, schemaInstruction, parseJsonText, toAppError } from './http'
import type { ImageProfile, LlmProvider, LlmRequest, LlmResponse, OutputMode } from './types'

// "high" detail: an image is fitted into 2048 px, then its short side into 768 px → 768 px square tiles keep
// full resolution. Limits: 50 MB request payload, 500 images.
export const OPENAI_PROFILE: ImageProfile = {
  overviewEdge: 2048, tileEdge: 768, maxTilesPerPage: 20, maxImages: 100,
  maxImageBytes: 15_000_000, maxTotalBytes: 35_000_000,
}

const AZURE_API_VERSION = '2025-04-01-preview'

export function openAiProvider(kind: 'openai' | 'azure', model: string): LlmProvider {
  const url = kind === 'azure'
    ? `https://${process.env.AZURE_AI_RESOURCE}.services.ai.azure.com/models/chat/completions?api-version=${AZURE_API_VERSION}`
    : `${(process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '')}/chat/completions`
  const headers: Record<string, string> = kind === 'azure'
    ? { 'api-key': process.env.AZURE_AI_KEY ?? '' }
    : { authorization: `Bearer ${process.env.OPENAI_API_KEY ?? ''}` }
  const keyVar = kind === 'azure' ? 'AZURE_AI_KEY' : 'OPENAI_API_KEY'

  let mode: OutputMode = 'native'
  let sendTemperature = true
  let tokenParam: 'max_completion_tokens' | 'max_tokens' = kind === 'azure' ? 'max_tokens' : 'max_completion_tokens'

  async function call(req: LlmRequest, m: OutputMode): Promise<LlmResponse> {
    const started = Date.now()
    const parts: any[] = []
    for (const img of req.images) {
      parts.push({ type: 'text', text: img.label })
      parts.push({ type: 'image_url', image_url: { url: `data:${img.mediaType};base64,${img.data}`, detail: 'high' } })
    }
    parts.push({ type: 'text', text: req.text })
    const messages: any[] = [
      { role: 'system', content: m === 'native' ? req.system : req.system + schemaInstruction(req) },
      { role: 'user', content: parts },
    ]
    if (req.retry) {
      messages.push({ role: 'assistant', content: req.retry.previous || '(no answer)' })
      messages.push({ role: 'user', content: retryText(req) })
    }
    const temperature = sendTemperature ? 0 : null
    const body: Record<string, unknown> = {
      model,
      messages,
      [tokenParam]: req.maxOutputTokens,
      ...(temperature !== null ? { temperature } : {}),
      ...(m === 'native'
        ? { response_format: { type: 'json_schema', json_schema: { name: req.schemaName, strict: true, schema: req.schema } } }
        : m === 'tool' ? { response_format: { type: 'json_object' } } : {}),
    }

    const data = await postJson(kind, url, headers, body)
    const choice = data.choices?.[0]
    if (choice?.message?.refusal || choice?.finish_reason === 'content_filter') throw new AppError(`${kind} declined the ${req.task} request.`, 422)
    if (choice?.finish_reason === 'length') throw new AppError(`${kind}'s ${req.task} answer was cut off at ${req.maxOutputTokens} tokens. Raise LLM_MAX_OUTPUT_TOKENS (if the model allows it).`, 502)
    const text: string = choice?.message?.content ?? ''
    const info = {
      provider: kind, model: data.model ?? model, mode: m, temperature,
      inputTokens: data.usage?.prompt_tokens ?? null, outputTokens: data.usage?.completion_tokens ?? null, ms: Date.now() - started,
    }
    console.log(`[llm:${kind}] ${req.task}: ${info.inputTokens ?? '?'} in / ${info.outputTokens ?? '?'} out tokens (${info.model}, ${m})`)
    return { json: parseJsonText(text), text, info }
  }

  return {
    name: kind,
    model,
    profile: OPENAI_PROFILE,
    async extract(req) {
      for (;;) {
        try {
          // 'tool' here = json_object mode (OpenAI has no separate tool fallback worth using for this)
          return await call(req, mode)
        } catch (err) {
          if (sendTemperature && rejects(err, 'temperature')) { sendTemperature = false; continue }
          if (tokenParam === 'max_completion_tokens' && rejects(err, 'max_completion_tokens')) { tokenParam = 'max_tokens'; continue }
          if (tokenParam === 'max_tokens' && rejects(err, "'max_tokens'", 'max_tokens is not supported')) { tokenParam = 'max_completion_tokens'; continue }
          if (mode === 'native' && rejects(err, 'json_schema', 'response_format')) { mode = 'tool'; continue }
          if (mode === 'tool' && rejects(err, 'json_object', 'response_format')) { mode = 'text'; continue }
          throw toAppError(err, kind, model, keyVar)
        }
      }
    },
  }
}
