/**
 * v2 drawing extraction pipeline (EXTRACTION_PIPELINE=v2; the existing ai.service extractDrawing stays the default):
 *
 *   1. drawing → page rasters at LLM_RENDER_DPI (300) + the PDF text layer (passed in)
 *   2. call 1: prompts/drawing_extraction.vN.md + images fitted to the provider + text layer → JSON (zod, 1 retry)
 *   3. code checks on the draft (tolerance text vs model numbers, table cells vs copies, balloon count / gaps)
 *   4. call 2: prompts/drawing_verification.vN.md + images + draft + checks → complete corrected JSON
 *      (LLM_VERIFY_PROVIDER may be another provider than call 1)
 *   5. final → app transcription (legacy.ts) → limits per size + review flags (review.ts), all in code
 *
 * saveRun() stores providers, models, prompt versions, both answers, flags and limits (drawing_extraction_runs).
 */
import { db } from '@/config/database'
import { drawingExtractionRuns } from '@/db/schema'
import type { AiExtractResult } from '@/services/ai.service'
import { normalizeTable } from '@/services/drawingNormalize'
import { pipelineProviders } from '@/services/llm/config'
import { extractStructured } from '@/services/llm/structured'
import type { LlmCallInfo, LlmProvider } from '@/services/llm/types'
import { imagesForProvider, loadDrawingPages, type DrawingPages, type PageImageMeta } from './pages'
import { fillTemplate, loadPrompt } from './prompts'
import { autoChecks, balloonChecks, characteristicFlags, limitsPerVariant, verifierFlags, type ReviewFlag, type VariantLimit } from './review'
import { extractionJsonSchema, extractionZ, toPromptShape, verificationJsonSchema, verificationZ, type Extraction, type Verification } from './schema'
import { toLegacy } from './legacy'

export interface PipelineCall extends LlmCallInfo {
  step: 'extract' | 'verify'
  attempts: number
  promptVersion: string
  images: number
  imageBytes: number
  pages: PageImageMeta[]
}

export type RunStatus = 'OK' | 'VERIFY_SKIPPED' | 'VERIFY_FAILED' | 'VERIFY_DISCARDED'

export interface PipelineRun {
  status: RunStatus
  calls: PipelineCall[]
  prompts: { extraction: string; verification: string | null }
  draft: Extraction
  verified: Verification | null
  final: Extraction
  /** What saveExtraction / drawingNormalize take */
  legacy: AiExtractResult
  flagsByBalloon: Record<string, ReviewFlag[]>
  runFlags: ReviewFlag[]
  computedLimits: Record<string, VariantLimit[]>
  flaggedCount: number
  ms: number
}

const maxTokens = () => {
  const n = parseInt(process.env.LLM_MAX_OUTPUT_TOKENS ?? '', 10)
  return Number.isFinite(n) && n > 0 ? n : 32000
}

const textLayerBlock = (text: string | null | undefined) => {
  const t = text?.trim()
  return t
    ? `The PDF's embedded text layer, one printed row per line (" | " separates items on the same row). It is exact where present, but it misses text that is part of an image (tables are often images) and does not show which balloon a number belongs to — the drawing images are authoritative:\n<text_layer>\n${t.slice(0, 40_000)}\n</text_layer>`
    : 'This file has no usable text layer — read everything from the images.'
}

export const pipelineEnabled = () => (process.env.EXTRACTION_PIPELINE ?? '').trim().toLowerCase() === 'v2'

export async function runDrawingPipeline(params: {
  filePath: string
  textLayer?: string | null
  /** Default: from .env (LLM_PROVIDER / LLM_VERIFY_PROVIDER) */
  providers?: { extract: LlmProvider; verify: LlmProvider | null }
  /** Rendered pages to reuse (comparison script: one rendering for every provider) */
  pages?: DrawingPages
}): Promise<PipelineRun> {
  const started = Date.now()
  const { extract, verify } = params.providers ?? pipelineProviders()
  const doc = params.pages ?? await loadDrawingPages(params.filePath)
  const textLayer = textLayerBlock(params.textLayer)
  const ep = loadPrompt('drawing_extraction')
  const calls: PipelineCall[] = []

  // ── Call 1: extraction ──────────────────────────────────────────────────────
  const exImages = await imagesForProvider(doc, extract.profile)
  const first = await extractStructured(extract, {
    task: 'drawing extraction',
    system: ep.system,
    images: exImages.images,
    text: fillTemplate(ep.userTemplate, { IMAGE_COUNT: String(exImages.images.length), PAGE_GUIDE: exImages.guide, TEXT_LAYER: textLayer }),
    schema: extractionJsonSchema,
    schemaName: 'drawing_extraction',
    maxOutputTokens: maxTokens(),
  }, extractionZ)
  calls.push({ ...first.info, step: 'extract', promptVersion: ep.version, images: exImages.images.length, imageBytes: exImages.bytes, pages: exImages.meta })
  const draft = first.data

  // ── Call 2: verification ────────────────────────────────────────────────────
  let status: RunStatus = 'VERIFY_SKIPPED'
  let verified: Verification | null = null
  let final: Extraction = draft
  let verificationVersion: string | null = null
  const runFlags: ReviewFlag[] = []
  if (verify) {
    try {
      const vp = loadPrompt('drawing_verification')
      verificationVersion = vp.version
      const draftMapped = toLegacy(draft, { renderedPages: doc.pages.length })
      const checks = autoChecks(draft, draftMapped.mapped, normalizeTable(draftMapped.result.sizeTable))
      const vImages = verify === extract ? exImages : await imagesForProvider(doc, verify.profile)
      const second = await extractStructured(verify, {
        task: 'drawing verification',
        system: fillTemplate(vp.system, { EXTRACTION_PROMPT: ep.system }),
        images: vImages.images,
        text: fillTemplate(vp.userTemplate, {
          IMAGE_COUNT: String(vImages.images.length),
          PAGE_GUIDE: vImages.guide,
          AUTO_CHECKS: checks.length ? checks.map(c => `- ${c}`).join('\n') : '- none',
          DRAFT_JSON: JSON.stringify(draft),
          TEXT_LAYER: textLayer,
        }),
        schema: verificationJsonSchema,
        schemaName: 'drawing_verification',
        maxOutputTokens: maxTokens(),
      }, verificationZ)
      calls.push({ ...second.info, step: 'verify', promptVersion: vp.version, images: vImages.images.length, imageBytes: vImages.bytes, pages: vImages.meta })
      verified = second.data
      // Never let the check silently drop most of the content
      if (verified.characteristics.length < draft.characteristics.length * 0.7) {
        status = 'VERIFY_DISCARDED'
        runFlags.push({ code: 'VERIFY_DISCARDED', message: `The verification returned only ${verified.characteristics.length} of ${draft.characteristics.length} balloons — the first reading is used; review every value` })
      } else {
        status = 'OK'
        const { review_log: _log, ...rest } = verified
        final = rest
      }
    } catch (err) {
      status = 'VERIFY_FAILED'
      console.warn('[pipeline] verification failed, keeping the first reading:', (err as Error)?.message)
      runFlags.push({ code: 'VERIFY_FAILED', message: `The verification call failed (${(err as Error)?.message ?? err}) — the first reading is used; review every value` })
    }
  } else {
    runFlags.push({ code: 'VERIFY_SKIPPED', message: 'No verification call (LLM_VERIFY_PROVIDER=none) — review every value' })
  }

  // ── Final: app transcription, flags, limits ─────────────────────────────────
  const { result: legacy, mapped } = toLegacy(final, { renderedPages: doc.pages.length })
  const table = normalizeTable(legacy.sizeTable)
  const flagsByBalloon: Record<string, ReviewFlag[]> = {}
  for (const m of mapped) {
    const f = characteristicFlags(m, table)
    if (f.length) flagsByBalloon[m.balloonNo] = [...(flagsByBalloon[m.balloonNo] ?? []), ...f]
  }
  if (status === 'OK' && verified) {
    const v = verifierFlags(draft, verified)
    for (const [b, f] of v.byBalloon) flagsByBalloon[b] = [...(flagsByBalloon[b] ?? []), ...f]
    runFlags.push(...v.run)
  }
  runFlags.push(...balloonChecks(final))
  const flaggedCount = Object.keys(flagsByBalloon).length
  legacy.warnings = [
    ...runFlags.filter(f => f.code !== 'OPEN_QUESTIONS').map(f => f.message),
    ...(flaggedCount ? [`${flaggedCount} balloon(s) are flagged for a closer look (⚑) — see the reasons on each row`] : []),
    ...legacy.warnings,
  ]

  return {
    status, calls,
    prompts: { extraction: ep.version, verification: verificationVersion },
    draft, verified, final, legacy, flagsByBalloon, runFlags,
    computedLimits: limitsPerVariant(legacy),
    flaggedCount,
    ms: Date.now() - started,
  }
}

type Q = Pick<typeof db, 'insert'>

/** Stores a run; returns its id. revisionId may be set later (new item from drawing). */
export async function saveRun(q: Q, run: PipelineRun, ctx: { revisionId?: string | null; fileName?: string | null } = {}): Promise<string> {
  const ex = run.calls.find(c => c.step === 'extract')!
  const vf = run.calls.find(c => c.step === 'verify')
  const [row] = await q.insert(drawingExtractionRuns).values({
    revisionId: ctx.revisionId ?? null,
    fileName: ctx.fileName?.slice(0, 200) ?? null,
    pipeline: 'v2',
    status: run.status,
    extractProvider: ex.provider,
    extractModel: ex.model.slice(0, 100),
    extractPromptVersion: run.prompts.extraction.slice(0, 100),
    verifyProvider: vf?.provider ?? null,
    verifyModel: vf?.model.slice(0, 100) ?? null,
    verifyPromptVersion: run.prompts.verification?.slice(0, 100) ?? null,
    calls: run.calls,
    draftResult: toPromptShape(run.draft),
    verifiedResult: run.verified ? { ...toPromptShape(run.verified), review_log: run.verified.review_log } : null,
    finalResult: toPromptShape(run.final),
    flagsByBalloon: run.flagsByBalloon,
    runFlags: run.runFlags,
    computedLimits: run.computedLimits,
    flaggedCount: run.flaggedCount,
    durationMs: run.ms,
  }).returning({ id: drawingExtractionRuns.id })
  return row.id
}
