/**
 * TEMPORARY test provider: OpenAI gpt-4o hosted on Azure AI Foundry.
 *
 * Enabled only with AI_PROVIDER=azure in apps/api/.env. Claude (AI_PROVIDER=anthropic, the default)
 * is the production provider — switch back by changing that one line; this file can then be deleted.
 *
 * Differences from the Claude path:
 *   - gpt-4o on Azure takes images, not PDFs → PDF pages are rendered to PNG first (max MAX_PAGES)
 *   - output capped at 16k tokens (long NC programs may be cut off)
 *   - drawing reading is less reliable than Claude — review every extracted value
 *
 * The key is read from AZURE_AI_KEY and is never logged.
 */
import { standardFontDataUrl } from '@/services/pdfFonts'
import { recordAiUsage } from './aiMetering'
import { AppError } from '@/middleware/errorHandler'
import type Anthropic from '@anthropic-ai/sdk'

type ContentBlock = Anthropic.Beta.Messages.BetaContentBlockParam

const API_VERSION = '2025-04-01-preview'
const MAX_PAGES = 6
const RENDER_SCALE = 2.5          // ~180 dpi: small dimension text stays legible
const MAX_OUTPUT_TOKENS = 16_384  // gpt-4o limit

export const azureDeployment = () => process.env.AZURE_AI_DEPLOYMENT || 'gpt-4o'

export function isAzureConfigured(): boolean {
  return !!process.env.AZURE_AI_RESOURCE && !!process.env.AZURE_AI_KEY
}

function endpoint() {
  return `https://${process.env.AZURE_AI_RESOURCE}.services.ai.azure.com/models/chat/completions?api-version=${API_VERSION}`
}

/** PDF (base64) → PNG data URLs, one per page, using the pdfjs legacy build (ships the canvas polyfills). */
async function renderPdf(base64: string): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const worker = import.meta.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')
  pdfjs.GlobalWorkerOptions.workerSrc = worker
  const task = pdfjs.getDocument({
    data: new Uint8Array(Buffer.from(base64, 'base64')),
    standardFontDataUrl: standardFontDataUrl(),
    verbosity: 0,
  })
  const pdf = await task.promise
  if (pdf.numPages > MAX_PAGES) {
    console.warn(`[ai:azure] drawing has ${pdf.numPages} pages — only the first ${MAX_PAGES} are sent`)
  }
  const pages: string[] = []
  for (let n = 1; n <= Math.min(pdf.numPages, MAX_PAGES); n++) {
    const page = await pdf.getPage(n)
    const vp = page.getViewport({ scale: RENDER_SCALE })
    const { canvas } = (pdf as any).canvasFactory.create(Math.ceil(vp.width), Math.ceil(vp.height))
    await page.render({ canvas, viewport: vp } as any).promise
    pages.push(`data:image/png;base64,${(canvas.toBuffer('image/png') as Buffer).toString('base64')}`)
  }
  await task.destroy()
  return pages
}

async function toChatParts(content: ContentBlock[]) {
  const parts: Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string; detail: 'high' } }> = []
  for (const block of content) {
    if (block.type === 'text') {
      parts.push({ type: 'text', text: block.text })
    } else if (block.type === 'document' && block.source.type === 'base64') {
      let pages: string[]
      try {
        pages = await renderPdf(block.source.data)
      } catch (err) {
        console.error('[ai:azure] PDF rendering failed', err)
        throw new AppError(`Could not convert the PDF to images for the Azure test model (${(err as Error)?.message ?? err}). Try uploading the drawing as PNG/JPG.`, 400)
      }
      pages.forEach((url, i) => {
        parts.push({ type: 'text', text: `Drawing page ${i + 1}:` })
        parts.push({ type: 'image_url', image_url: { url, detail: 'high' } })
      })
    } else if (block.type === 'image' && block.source.type === 'base64') {
      parts.push({ type: 'image_url', image_url: { url: `data:${block.source.media_type};base64,${block.source.data}`, detail: 'high' } })
    }
  }
  return parts
}

/** One schema-constrained chat completion; returns the raw JSON text. */
export async function azureChatJson(opts: {
  task: string
  system: string
  content: ContentBlock[]
  jsonSchema: Record<string, unknown>
  maxTokens: number
}): Promise<string> {
  if (!isAzureConfigured()) {
    throw new AppError('AI_PROVIDER=azure but AZURE_AI_RESOURCE / AZURE_AI_KEY are missing in apps/api/.env', 503)
  }

  const body = {
    model: azureDeployment(),
    max_tokens: Math.min(opts.maxTokens, MAX_OUTPUT_TOKENS),
    temperature: 0.1,
    messages: [
      { role: 'system', content: opts.system },
      { role: 'user', content: await toChatParts(opts.content) },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: { name: opts.task.replace(/[^a-zA-Z0-9_-]/g, '_'), strict: true, schema: opts.jsonSchema },
    },
  }

  let res: Response
  try {
    res = await fetch(endpoint(), {
      method: 'POST',
      headers: { 'api-key': process.env.AZURE_AI_KEY!, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10 * 60_000),
    })
  } catch (err) {
    throw new AppError(`Azure AI service unreachable during ${opts.task}. Please retry.`, 502)
  }

  const data: any = await res.json().catch(() => ({}))
  if (!res.ok) {
    const code = data?.error?.code ?? res.status
    if (res.status === 401) throw new AppError('Azure AI rejected the key (401). Check AZURE_AI_KEY in apps/api/.env.', 502)
    if (code === 'DeploymentNotFound') throw new AppError(`Azure deployment "${azureDeployment()}" not found. Set AZURE_AI_DEPLOYMENT in apps/api/.env.`, 502)
    if (res.status === 429) throw new AppError('Azure AI rate limit reached. Wait a minute and try again.', 429)
    if (code === 'content_filter') throw new AppError(`Azure content filter blocked the ${opts.task} request.`, 422)
    throw new AppError(`Azure AI error during ${opts.task} (${res.status}): ${String(data?.error?.message ?? '').slice(0, 200)}`, 502)
  }

  const choice = data.choices?.[0]
  if (choice?.finish_reason === 'length') {
    throw new AppError(`Azure test model output for ${opts.task} was too long and got cut off (16k token limit). Claude does not have this limit.`, 502)
  }
  if (choice?.finish_reason === 'content_filter') throw new AppError(`Azure content filter blocked the ${opts.task} response.`, 422)
  if (choice?.message?.refusal) throw new AppError(`Azure model declined the ${opts.task} request.`, 422)

  await recordAiUsage({
    task: opts.task, provider: 'azure', model: String(data.model ?? azureDeployment()),
    usage: { inputTokens: Number(data.usage?.prompt_tokens ?? 0), outputTokens: Number(data.usage?.completion_tokens ?? 0) },
  })
  console.log(`[ai:azure] ${opts.task}: ${data.usage?.prompt_tokens ?? '?'} in / ${data.usage?.completion_tokens ?? '?'} out tokens (${data.model ?? azureDeployment()})`)
  return String(choice?.message?.content ?? '')
}
