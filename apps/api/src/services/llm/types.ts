/**
 * Provider-neutral LLM call for structured extraction: one system prompt, images, a user text and a JSON schema
 * in → parsed JSON out. Adapters (claude.ts, openai.ts, gemini.ts) use their provider's native structured-output
 * feature and fall back to plainer modes when a model does not support it.
 */

export type ProviderName = 'claude' | 'openai' | 'azure' | 'gemini'
export const PROVIDER_NAMES: readonly ProviderName[] = ['claude', 'openai', 'azure', 'gemini']

export interface LlmImage {
  /** Short caption sent as text right before the image ("Page 1 — tile r1c2 …") */
  label: string
  mediaType: 'image/png' | 'image/jpeg'
  /** base64, no data: prefix */
  data: string
  width: number
  height: number
}

/** What a provider accepts per request; images are cut / scaled to fit (see drawingPipeline/pages.ts). */
export interface ImageProfile {
  /** Long edge of the full-page overview image */
  overviewEdge: number
  /** Edge of the square zoomed tiles — about the size the model reads without downscaling */
  tileEdge: number
  maxTilesPerPage: number
  maxImages: number
  /** Raw (not base64) bytes */
  maxImageBytes: number
  maxTotalBytes: number
}

export interface LlmRequest {
  /** For logs and error messages, e.g. "drawing extraction" */
  task: string
  system: string
  images: LlmImage[]
  text: string
  /** JSON schema of the answer (object root, additionalProperties false, every key required) */
  schema: Record<string, unknown>
  schemaName: string
  maxOutputTokens: number
  /** Second attempt after the answer failed validation: the previous answer and the errors */
  retry?: { previous: string; errors: string }
}

export type OutputMode = 'native' | 'tool' | 'text'

export interface LlmCallInfo {
  provider: ProviderName
  /** Model that answered (can differ from the requested one, e.g. a server-side fallback) */
  model: string
  mode: OutputMode
  /** null = not sent (the model does not accept it, e.g. with thinking / reasoning) */
  temperature: number | null
  inputTokens: number | null
  outputTokens: number | null
  ms: number
}

export interface LlmResponse {
  /** Parsed JSON (not validated yet) */
  json: unknown
  /** The answer as text (for the retry message and debugging) */
  text: string
  info: LlmCallInfo
}

export interface LlmProvider {
  name: ProviderName
  model: string
  profile: ImageProfile
  extract(req: LlmRequest): Promise<LlmResponse>
}

/** The answer was not JSON — the caller may retry with the error. */
export class LlmOutputError extends Error {
  constructor(message: string, readonly raw: string) { super(message) }
}
