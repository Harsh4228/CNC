// Shared helpers for the fetch-based adapters (OpenAI, Azure, Gemini) and for JSON-schema handling.
import { AppError } from '@/middleware/errorHandler'
import { LlmOutputError, type LlmRequest, type ProviderName } from './types'

/** Non-2xx answer from a provider API */
export class HttpError extends Error {
  constructor(readonly status: number, readonly body: string, readonly provider: ProviderName) {
    super(`${provider} API ${status}: ${body.slice(0, 500)}`)
  }
}

const TIMEOUT_MS = 15 * 60_000

/** POST JSON with a long timeout; 429 / 5xx are retried twice with backoff. Never logs headers (keys). */
export async function postJson(provider: ProviderName, url: string, headers: Record<string, string>, body: unknown): Promise<any> {
  let last: unknown
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise(r => setTimeout(r, 2000 * 2 ** attempt))
    let res: Response
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (err) {
      last = err
      continue  // network error / timeout
    }
    const text = await res.text()
    if (res.ok) {
      try { return JSON.parse(text) } catch { throw new AppError(`${provider} returned a response that is not JSON`, 502) }
    }
    last = new HttpError(res.status, text, provider)
    if (res.status !== 429 && res.status < 500) break
  }
  throw last instanceof Error ? last : new Error(String(last))
}

/** A 400 whose message mentions one of the words — used to step down to a plainer request mode. */
export const rejects = (err: unknown, ...words: string[]) =>
  err instanceof HttpError && err.status === 400 && words.some(w => err.body.toLowerCase().includes(w.toLowerCase()))

/** Provider HTTP error → message the user can act on. */
export function toAppError(err: unknown, provider: ProviderName, model: string, keyVar: string): Error {
  if (err instanceof AppError) return err
  if (err instanceof HttpError) {
    if (err.status === 401 || err.status === 403) return new AppError(`${provider} rejected the API key (${err.status}). Check ${keyVar} in apps/api/.env.`, 502)
    if (err.status === 404) return new AppError(`${provider} model "${model}" was not found. Check the model name in apps/api/.env.`, 502)
    if (err.status === 429) return new AppError(`${provider} rate limit reached. Wait a minute and try again.`, 429)
    if (err.status === 400) return new AppError(`${provider} could not process the request: ${err.body.slice(0, 300)}`, 400)
    return new AppError(`${provider} service error (${err.status}). Please retry.`, 502)
  }
  if (err instanceof Error && /timeout|abort/i.test(err.name + err.message)) return new AppError(`${provider} did not answer in time. Please retry.`, 504)
  return err instanceof Error ? err : new Error(String(err))
}

/** Text answer → JSON (tolerates a ```json fence or text around the object in the plain-text fallback mode). */
export function parseJsonText(text: string): unknown {
  try { return JSON.parse(text) } catch { /* fall through */ }
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  const candidate = fenced?.[1] ?? text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)
  try { return JSON.parse(candidate) } catch {
    throw new LlmOutputError('The answer is not valid JSON', text)
  }
}

/** Appended to the system prompt in the plain-text fallback mode (no native schema support). */
export const schemaInstruction = (req: LlmRequest) =>
  `\n\nReturn ONLY one JSON object (no markdown fences, no text before or after it) that validates against this JSON schema:\n${JSON.stringify(req.schema)}`

/** The message sent after a failed validation (second and last attempt). */
export const retryText = (req: LlmRequest) =>
  `Your previous answer did not pass validation:\n${req.retry!.errors}\n\nReturn the complete corrected JSON object (every record, every key), not only the changes.`
