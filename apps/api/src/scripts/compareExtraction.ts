/**
 * Runs one drawing through the existing pipeline and the v2 pipeline on every configured provider, and writes a
 * side-by-side comparison per balloon (value, tolerance / limits, confidence, review flags).
 * Each contender's result goes through the same code (drawingNormalize) — only the reading differs.
 *
 *   bun run compare:extraction <drawing.pdf|png> [options]          (from apps/api; costs API credits)
 *
 *   --providers claude,openai,gemini   v2 contenders (default: every provider with a key in .env)
 *   --model openai=gpt-4.1             model per provider (repeatable; default: LLM_MODEL / per-provider default)
 *   --verify same|none|<provider>      verification call of the v2 runs (default same = each checks its own reading)
 *   --no-legacy                        leave out the existing pipeline (ai.service extractDrawing)
 *   --truth <revisionId>               score against the VERIFIED dimensions of that drawing revision (needs the DB)
 *   --variant <size>                   size of a table drawing (default: the truth revision's size, else the first row)
 *   --out <dir>                        output folder (default compare-out/, git-ignored)
 */
import * as fs from 'fs'
import * as path from 'path'
import { extractDrawing, isAiConfigured, AI_MODEL, type AiExtractResult } from '@/services/ai.service'
import { normalizeTable, pickVariant, resolveDrawing } from '@/services/drawingNormalize'
import { runDrawingPipeline, type PipelineRun } from '@/services/drawingPipeline/pipeline'
import { loadDrawingPages } from '@/services/drawingPipeline/pages'
import { configuredProviders, createProvider, parseProvider } from '@/services/llm/config'
import type { ProviderName } from '@/services/llm/types'
import type { ReviewFlag } from '@/services/drawingPipeline/review'

interface BalloonResult { name: string; nominal: string | null; lsl: string | null; usl: string | null; tol: string | null; confidence: number | null; flags: string[] }
interface Contender {
  id: string
  label: string
  ok: boolean
  error?: string
  ms: number
  tokens?: { in: number; out: number }
  prompts?: string
  status?: string
  runFlags?: string[]
  balloons: Map<string, BalloonResult>
  raw?: unknown
}
interface Truth { balloon: string; name: string; nominal: string | null; lsl: string | null; usl: string | null }

// ── Arguments ─────────────────────────────────────────────────────────────────

const argv = process.argv.slice(2)
const flag = (name: string) => argv.includes(`--${name}`)
const opt = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined }
const opts = (name: string) => argv.flatMap((a, i) => (a === `--${name}` && argv[i + 1] ? [argv[i + 1]] : []))
const file = argv.find((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'))
if (!file || !fs.existsSync(file)) {
  console.error('Usage: bun run compare:extraction <drawing.pdf|png> [--providers claude,openai,gemini] [--model p=model] [--verify same|none|p] [--no-legacy] [--truth <revisionId>] [--variant <size>] [--out <dir>]')
  process.exit(1)
}
const models = Object.fromEntries(opts('model').map(m => m.split('=')).filter(p => p.length === 2).map(([p, m]) => [parseProvider(p)!, m])) as Partial<Record<ProviderName, string>>
const providers: ProviderName[] = opt('providers')
  ? opt('providers')!.split(',').map(p => parseProvider(p)!).filter(Boolean)
  : configuredProviders().filter(p => p !== 'azure')
const verifyMode = (opt('verify') ?? 'same').toLowerCase()

// ── Helpers ───────────────────────────────────────────────────────────────────

const numEq = (a: string | null, b: string | null) => (a == null || a === '') && (b == null || b === '')
  ? true : a != null && b != null && a !== '' && b !== '' && Math.abs(Number(a) - Number(b)) < 1e-6
const csv = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
const md = (v: unknown) => (v == null || v === '' ? '—' : String(v).replace(/\|/g, '\\|').replace(/\n/g, ' '))
const limits = (b?: BalloonResult) => (b ? (b.lsl != null || b.usl != null ? `${b.lsl ?? '…'} – ${b.usl ?? '…'}` : b.tol ?? '—') : '—')

function resolveBalloons(x: AiExtractResult, variant: string | null, run?: PipelineRun): Map<string, BalloonResult> {
  const table = normalizeTable(x.sizeTable)
  const row = pickVariant(table, { requested: variant }) ?? (table.isParametric ? table.rows[0] ?? null : null)
  const r = resolveDrawing({ sizeTable: table, dimensions: x.dimensions, generalTolerance: x.part.generalTolerance }, { variant: row, gauges: [] })
  const conf = new Map(run?.final.characteristics.map(c => [String(c.balloon), c.confidence]) ?? [])
  const out = new Map<string, BalloonResult>()
  r.dimensions.forEach((d, i) => {
    const key = d.balloonNo ?? `#${i + 1} ${d.dimensionName}`
    out.set(key, {
      name: d.dimensionName, nominal: d.nominalValue, lsl: d.lowerLimit, usl: d.upperLimit, tol: d.toleranceText,
      confidence: conf.get(key) ?? null,
      flags: (run?.flagsByBalloon[key] ?? []).map((f: ReviewFlag) => f.code),
    })
  })
  return out
}

async function loadTruth(revisionId: string): Promise<{ truth: Truth[]; variant: string | null }> {
  const { db } = await import('@/config/database')
  const { drawingDimensions, drawingExtractions } = await import('@/db/schema')
  const { and, eq, isNotNull } = await import('drizzle-orm')
  const rows = await db.select({
    balloon: drawingDimensions.balloonNo, name: drawingDimensions.dimensionName, nominal: drawingDimensions.nominalValue,
    lsl: drawingDimensions.lowerLimit, usl: drawingDimensions.upperLimit,
  }).from(drawingDimensions).where(and(eq(drawingDimensions.revisionId, revisionId), isNotNull(drawingDimensions.verifiedAt)))
  const [ext] = await db.select({ size: drawingExtractions.selectedVariant }).from(drawingExtractions).where(eq(drawingExtractions.revisionId, revisionId)).limit(1)
  if (!rows.length) throw new Error(`Revision ${revisionId} has no verified dimensions — verify them in the Dimensions tab first`)
  return { truth: rows.filter(r => r.balloon).map(r => ({ ...r, balloon: r.balloon! })), variant: ext?.size ?? null }
}

// ── Run ───────────────────────────────────────────────────────────────────────

const main = async () => {
  const started = new Date()
  const truthRev = opt('truth')
  const { truth, variant: truthVariant } = truthRev ? await loadTruth(truthRev) : { truth: [] as Truth[], variant: null }
  const variant = opt('variant') ?? truthVariant
  const isPdf = path.extname(file).toLowerCase() === '.pdf'
  const textLayer = isPdf ? await import('@/services/pdfExtract.service').then(m => m.getRawPdfText(file)).catch(() => null) : null
  console.log(`Rendering ${file} …`)
  const pages = await loadDrawingPages(file)
  console.log(`${pages.pages.length} page(s) at ${pages.pages.map(p => p.dpi ?? '?').join('/')} dpi`)

  const contenders: Contender[] = []

  if (!flag('no-legacy')) {
    const t0 = Date.now()
    if (!isAiConfigured()) {
      contenders.push({ id: 'existing', label: `existing (${AI_MODEL})`, ok: false, error: 'not configured', ms: 0, balloons: new Map() })
    } else {
      console.log(`existing pipeline (${AI_MODEL}) …`)
      try {
        const x = await extractDrawing({ filePath: file, textLayer: textLayer?.slice(0, 40_000) })
        contenders.push({ id: 'existing', label: `existing (${AI_MODEL})`, ok: true, ms: Date.now() - t0, balloons: resolveBalloons(x, variant), raw: x })
      } catch (err) {
        contenders.push({ id: 'existing', label: `existing (${AI_MODEL})`, ok: false, error: (err as Error).message, ms: Date.now() - t0, balloons: new Map() })
      }
    }
  }

  for (const p of providers) {
    const t0 = Date.now()
    let label = `v2 ${p}`
    try {
      const extract = createProvider(p, models[p])
      const vName = verifyMode === 'same' ? p : verifyMode === 'none' ? null : parseProvider(verifyMode)
      const verify = vName === null ? null : vName === p ? extract : createProvider(vName!, models[vName!])
      label = `v2 ${p}/${extract.model}${verify ? ` → verify ${verify.name}/${verify.model}` : ' (no verify)'}`
      console.log(`${label} …`)
      const run = await runDrawingPipeline({ filePath: file, textLayer, providers: { extract, verify }, pages })
      contenders.push({
        id: `v2-${p}`, label, ok: true, ms: Date.now() - t0,
        tokens: { in: run.calls.reduce((s, c) => s + (c.inputTokens ?? 0), 0), out: run.calls.reduce((s, c) => s + (c.outputTokens ?? 0), 0) },
        prompts: [run.prompts.extraction, run.prompts.verification].filter(Boolean).join(' + '),
        status: run.status,
        runFlags: run.runFlags.map(f => f.message),
        balloons: resolveBalloons(run.legacy, variant, run),
        raw: run,
      })
    } catch (err) {
      contenders.push({ id: `v2-${p}`, label, ok: false, error: (err as Error).message, ms: Date.now() - t0, balloons: new Map() })
    }
  }

  // ── Report ──────────────────────────────────────────────────────────────────
  const outDir = path.resolve(opt('out') ?? 'compare-out', `${started.toISOString().replace(/[:.]/g, '-')}-${path.basename(file).replace(/[^\w.-]/g, '_')}`)
  fs.mkdirSync(path.join(outDir, 'raw'), { recursive: true })
  for (const c of contenders) if (c.raw) fs.writeFileSync(path.join(outDir, 'raw', `${c.id}.json`), JSON.stringify(c.raw, null, 1))

  const ok = contenders.filter(c => c.ok)
  const keys = [...new Set([...truth.map(t => t.balloon), ...ok.flatMap(c => [...c.balloons.keys()])])]
    .sort((a, b) => (parseInt(a, 10) || 1e9) - (parseInt(b, 10) || 1e9) || a.localeCompare(b))
  const truthMap = new Map(truth.map(t => [t.balloon, t]))

  const score = (c: Contender) => {
    if (!truth.length) return null
    let nominal = 0; let lim = 0; let missing = 0
    for (const t of truth) {
      const b = c.balloons.get(t.balloon)
      if (!b) { missing++; continue }
      if (numEq(b.nominal, t.nominal)) nominal++
      if (numEq(b.lsl, t.lsl) && numEq(b.usl, t.usl)) lim++
    }
    const extra = [...c.balloons.keys()].filter(k => !truthMap.has(k)).length
    return { nominal, lim, missing, extra, total: truth.length }
  }

  const lines: string[] = []
  lines.push(`# Drawing extraction comparison — ${path.basename(file)}`, '')
  lines.push(`${started.toISOString()} · ${pages.pages.length} page(s) rendered at ${pages.pages.map(p => p.dpi ?? '?').join('/')} dpi${variant ? ` · size ${variant}` : ''}${truthRev ? ` · scored against verified revision ${truthRev} (${truth.length} balloons)` : ' · no reference (use --truth <revisionId> to score)'}`, '')
  lines.push('| Contender | Status | Balloons | Flagged | Time | Tokens in/out | Prompts' + (truth.length ? ' | Nominal ✓ | Limits ✓ | Missing | Extra' : '') + ' |')
  lines.push('|---|---|---|---|---|---|---' + (truth.length ? '|---|---|---|---' : '') + '|')
  for (const c of contenders) {
    const s = c.ok ? score(c) : null
    const flagged = [...c.balloons.values()].filter(b => b.flags.length).length
    lines.push(`| ${md(c.label)} | ${c.ok ? c.status ?? 'OK' : `ERROR: ${md(c.error)}`} | ${c.balloons.size} | ${c.id === 'existing' ? 'n/a' : flagged} | ${(c.ms / 1000).toFixed(0)} s | ${c.tokens ? `${c.tokens.in} / ${c.tokens.out}` : '—'} | ${md(c.prompts)}`
      + (truth.length ? ` | ${s ? `${s.nominal}/${s.total}` : '—'} | ${s ? `${s.lim}/${s.total}` : '—'} | ${s?.missing ?? '—'} | ${s?.extra ?? '—'}` : '') + ' |')
  }
  for (const c of ok.filter(c => c.runFlags?.length)) lines.push('', `**${c.label}** — ${c.runFlags!.map(md).join(' · ')}`)

  lines.push('', '## Per balloon', '', 'Each cell: nominal · limits (LSL – USL, or the tolerance text) · confidence · ⚑ flags. ✗ = differs from the reference.', '')
  lines.push(`| Balloon |${truth.length ? ' Reference |' : ''} ${ok.map(c => md(c.label)).join(' | ')} |`)
  lines.push(`|---|${truth.length ? '---|' : ''}${ok.map(() => '---').join('|')}|`)
  for (const k of keys) {
    const t = truthMap.get(k)
    const cells = ok.map(c => {
      const b = c.balloons.get(k)
      if (!b) return t ? '✗ missing' : '—'
      const bad = t && !(numEq(b.nominal, t.nominal) && numEq(b.lsl, t.lsl) && numEq(b.usl, t.usl)) ? '✗ ' : ''
      return `${bad}${md(b.nominal)} · ${md(limits(b))}${b.confidence != null ? ` · ${b.confidence.toFixed(2)}` : ''}${b.flags.length ? ` · ⚑ ${b.flags.join(', ')}` : ''}`
    })
    lines.push(`| ${md(k)} |${truth.length ? ` ${t ? `${md(t.nominal)} · ${md(t.lsl ?? '…')} – ${md(t.usl ?? '…')}` : '—'} |` : ''} ${cells.join(' | ')} |`)
  }
  fs.writeFileSync(path.join(outDir, 'report.md'), lines.join('\n') + '\n')

  const header = ['balloon', ...(truth.length ? ['ref_nominal', 'ref_lsl', 'ref_usl'] : []), ...ok.flatMap(c => [`${c.id}_name`, `${c.id}_nominal`, `${c.id}_lsl`, `${c.id}_usl`, `${c.id}_tolerance`, `${c.id}_confidence`, `${c.id}_flags`])]
  const rows = keys.map(k => {
    const t = truthMap.get(k)
    return [k, ...(truth.length ? [t?.nominal, t?.lsl, t?.usl] : []), ...ok.flatMap(c => {
      const b = c.balloons.get(k)
      return [b?.name, b?.nominal, b?.lsl, b?.usl, b?.tol, b?.confidence, b?.flags.join(' ')]
    })]
  })
  fs.writeFileSync(path.join(outDir, 'balloons.csv'), [header, ...rows].map(r => r.map(csv).join(',')).join('\n') + '\n')

  console.log(`\nReport: ${path.join(outDir, 'report.md')}`)
  for (const c of contenders) console.log(`  ${c.ok ? '✓' : '✗'} ${c.label}${c.ok ? ` — ${c.balloons.size} balloons, ${(c.ms / 1000).toFixed(0)} s` : ` — ${c.error}`}`)
  process.exit(0)
}

main().catch(err => { console.error(err); process.exit(1) })
