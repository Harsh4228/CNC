/**
 * Provider + model selection from apps/api/.env (keys are read here and never logged):
 *   LLM_PROVIDER         claude | openai | azure | gemini            (default claude)
 *   LLM_MODEL            model of LLM_PROVIDER                         (default per provider, below)
 *   LLM_VERIFY_PROVIDER  provider of the verification call            (default = LLM_PROVIDER; "none" skips the call)
 *   LLM_VERIFY_MODEL     model of the verification call               (default = that provider's default / LLM_MODEL)
 *   ANTHROPIC_API_KEY · OPENAI_API_KEY (+ OPENAI_BASE_URL) · GEMINI_API_KEY · AZURE_AI_RESOURCE + AZURE_AI_KEY
 *   Per-provider default models: ANTHROPIC_MODEL, OPENAI_MODEL, GEMINI_MODEL, AZURE_AI_DEPLOYMENT
 */
import { AppError } from '@/middleware/errorHandler'
import { claudeProvider } from './claude'
import { geminiProvider } from './gemini'
import { openAiProvider } from './openai'
import { PROVIDER_NAMES, type LlmProvider, type ProviderName } from './types'
import { aiModuleOn } from '@/platform/aiModule'
import { recordAiUsage } from '../aiMetering'

const set = (v: string | undefined) => !!v && !v.startsWith('your-')

const KEYS: Record<ProviderName, () => boolean> = {
  claude: () => set(process.env.ANTHROPIC_API_KEY),
  openai: () => set(process.env.OPENAI_API_KEY),
  azure: () => set(process.env.AZURE_AI_RESOURCE) && set(process.env.AZURE_AI_KEY),
  gemini: () => set(process.env.GEMINI_API_KEY),
}
const KEY_HINT: Record<ProviderName, string> = {
  claude: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY', azure: 'AZURE_AI_RESOURCE and AZURE_AI_KEY', gemini: 'GEMINI_API_KEY',
}

export function defaultModel(name: ProviderName): string {
  switch (name) {
    case 'claude': return process.env.ANTHROPIC_MODEL || 'claude-opus-5'
    case 'openai': return process.env.OPENAI_MODEL || 'gpt-4.1'
    case 'azure': return process.env.AZURE_AI_DEPLOYMENT || 'gpt-4o'
    case 'gemini': return process.env.GEMINI_MODEL || 'gemini-2.5-pro'
  }
}

export function parseProvider(v: string | undefined | null): ProviderName | null {
  const name = (v ?? '').trim().toLowerCase()
  if (!name) return null
  if (name === 'anthropic') return 'claude'
  if (name === 'google') return 'gemini'
  if ((PROVIDER_NAMES as readonly string[]).includes(name)) return name as ProviderName
  throw new AppError(`Unknown LLM provider "${v}" — use claude, openai, azure or gemini`, 500)
}

export const isProviderConfigured = (name: ProviderName) => KEYS[name]()

export function createProvider(name: ProviderName, model?: string | null): LlmProvider {
  if (!isProviderConfigured(name)) throw new AppError(`LLM provider "${name}" is not configured. Add ${KEY_HINT[name]} to apps/api/.env and restart the API.`, 503)
  const m = model?.trim() || defaultModel(name)
  if (name === 'claude') return claudeProvider(m)
  return metered(name === 'gemini' ? geminiProvider(m) : openAiProvider(name, m))
}

/** Records the tokens of every answer of a provider that does not meter itself (Claude does, in claude.ts) */
const metered = (p: LlmProvider): LlmProvider => ({
  ...p,
  async extract(req) {
    const res = await p.extract(req)
    await recordAiUsage({
      task: req.task, provider: res.info.provider, model: res.info.model,
      usage: { inputTokens: res.info.inputTokens ?? 0, outputTokens: res.info.outputTokens ?? 0 },
    })
    return res
  },
})

const extractName = () => parseProvider(process.env.LLM_PROVIDER) ?? 'claude'

/** Providers of the two pipeline calls (verify null when LLM_VERIFY_PROVIDER=none). */
export function pipelineProviders(): { extract: LlmProvider; verify: LlmProvider | null } {
  const ex = extractName()
  const extract = createProvider(ex, process.env.LLM_MODEL)
  const vRaw = (process.env.LLM_VERIFY_PROVIDER ?? '').trim().toLowerCase()
  if (vRaw === 'none' || vRaw === 'off') return { extract, verify: null }
  const vf = parseProvider(vRaw) ?? ex
  const vModel = process.env.LLM_VERIFY_MODEL || (vf === ex ? process.env.LLM_MODEL : null)
  return { extract, verify: vf === ex && !process.env.LLM_VERIFY_MODEL ? extract : createProvider(vf, vModel) }
}

export function pipelineConfigured(): boolean {
  if (!aiModuleOn()) return false
  try {
    const ex = extractName()
    return isProviderConfigured(ex)
  } catch { return false }
}

/** For the status endpoint: what the pipeline would use (no keys). */
export function pipelineDescription() {
  const ex = extractName()
  const vRaw = (process.env.LLM_VERIFY_PROVIDER ?? '').trim().toLowerCase()
  const vf = vRaw === 'none' || vRaw === 'off' ? null : parseProvider(vRaw) ?? ex
  return {
    extract: `${ex}/${process.env.LLM_MODEL || defaultModel(ex)}`,
    verify: vf ? `${vf}/${process.env.LLM_VERIFY_MODEL || (vf === ex ? process.env.LLM_MODEL || defaultModel(vf) : defaultModel(vf))}` : null,
  }
}

export const configuredProviders = () => PROVIDER_NAMES.filter(isProviderConfigured)
