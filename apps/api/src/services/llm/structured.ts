// Structured call with validation: the answer must pass the zod schema; if it does not (or is not JSON), the
// call is repeated ONCE with the validation errors sent back to the model.
import { z } from 'zod'
import { AppError } from '@/middleware/errorHandler'
import { LlmOutputError, type LlmCallInfo, type LlmProvider, type LlmRequest } from './types'

export interface StructuredResult<T> {
  data: T
  /** The JSON as the model returned it (before zod defaults / transforms) */
  raw: unknown
  info: LlmCallInfo & { attempts: number }
}

const issuesText = (err: z.ZodError) => err.issues.slice(0, 40)
  .map(i => `- ${i.path.length ? i.path.join('.') : '(root)'}: ${i.message}`)
  .join('\n') + (err.issues.length > 40 ? `\n- … and ${err.issues.length - 40} more` : '')

export async function extractStructured<S extends z.ZodTypeAny>(provider: LlmProvider, req: LlmRequest, schema: S): Promise<StructuredResult<z.output<S>>> {
  let previous = ''
  let errors = ''
  let tokensIn = 0
  let tokensOut = 0
  let ms = 0
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await provider.extract(attempt === 1 ? req : { ...req, retry: { previous, errors } })
      tokensIn += res.info.inputTokens ?? 0
      tokensOut += res.info.outputTokens ?? 0
      ms += res.info.ms
      const parsed = schema.safeParse(res.json)
      const info = { ...res.info, inputTokens: tokensIn || res.info.inputTokens, outputTokens: tokensOut || res.info.outputTokens, ms, attempts: attempt }
      if (parsed.success) return { data: parsed.data, raw: res.json, info }
      previous = res.text
      errors = issuesText(parsed.error)
      console.warn(`[llm:${provider.name}] ${req.task}: answer failed validation (attempt ${attempt})\n${errors}`)
    } catch (err) {
      if (!(err instanceof LlmOutputError)) throw err
      previous = err.raw.slice(0, 200_000)
      errors = `- the answer is not valid JSON (${err.message})`
      console.warn(`[llm:${provider.name}] ${req.task}: answer is not JSON (attempt ${attempt})`)
    }
  }
  throw new AppError(`${provider.name}/${provider.model}: the ${req.task} answer did not match the expected format twice. Please retry.`, 502)
}
