// Super admin → AI billing. AI costs us money per use (we pay the provider's API); the company pays us. This page:
//   1. Income: the month's AI tasks, what the provider charged us, what companies were billed, and the margin (our AI income).
//   2. USD → ₹ rate (applies to calls from now on).
//   3. Each company: its adjustment % (on top of the price list) and an optional monthly ₹ budget.
//   4. The price list: the provider's original cost per model — and the adjustment % clients pay on it (0 = sold at cost,
//      + = a margin, − = a discount). Changing a price never changes what was already billed.
//   5. Chat quotations (companies with the chat_quotes module): quotations charged, quotation fees and the chat-quote
//      AI (a part of "Billed", never added twice), the total to bill (AI billed + fees), and the fee per quotation.
import { PageHeader } from '@/components/shared/PageHeader'
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { StatTile } from '@/components/shared/StatTile'
import { toast } from '@/components/ui/use-toast'
import { platformApi, type AiCompanyUsage, type AiPriceRow, type AiUsageMonth } from '@/lib/platformApi'
import { confirmAction } from '@/lib/confirmAction'

const errText = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? (e instanceof Error ? e.message : 'Something went wrong')
const inr = (v: number) => `₹${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const usd = (v: number) => `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
const tok = (v: number) => (v >= 1_000_000 ? `${(v / 1_000_000).toFixed(2)} M` : v >= 1_000 ? `${(v / 1_000).toFixed(1)} K` : String(v))
const thisMonth = () => new Date().toISOString().slice(0, 7)
const monthChoices = () => Array.from({ length: 12 }, (_, i) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i); return d.toISOString().slice(0, 7) })

function Tile({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: 'good' | 'plain' }) {
  return (
    <div className={`rounded-xl border p-4 ${tone === 'good' ? 'border-2 border-emerald-400 bg-emerald-50 dark:bg-emerald-950/30' : ''}`}>
      <p className="text-sm font-medium text-muted-foreground">{label}</p>
      <p className={`text-2xl font-bold tabular-nums ${tone === 'good' ? 'text-emerald-700 dark:text-emerald-300' : ''}`}>{value}</p>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  )
}

function CompanyRow({ c, month }: { c: AiCompanyUsage; month: string }) {
  const qc = useQueryClient()
  const [adj, setAdj] = useState(String(c.adjustPct))
  const [cap, setCap] = useState(c.monthlyCapInr == null ? '' : String(c.monthlyCapInr))
  useEffect(() => { setAdj(String(c.adjustPct)); setCap(c.monthlyCapInr == null ? '' : String(c.monthlyCapInr)) }, [c.adjustPct, c.monthlyCapInr])
  const dirty = Number(adj) !== c.adjustPct || (cap.trim() === '' ? c.monthlyCapInr != null : Number(cap) !== c.monthlyCapInr)
  const save = useMutation({
    mutationFn: () => platformApi.saveCompanyAi(c.id, { adjustPct: Number(adj) || 0, monthlyCapInr: cap.trim() === '' ? null : Number(cap) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['platform', 'ai-usage', month] }); toast({ title: `${c.name}: saved` }) },
    onError: (e) => toast({ title: 'Not saved', description: errText(e), variant: 'destructive' }),
  })
  const over = c.monthlyCapInr != null && c.billedInr >= c.monthlyCapInr
  return (
    <tr className="align-top">
      <td className="px-3 py-2"><span className="font-medium">{c.name}</span><span className="block font-mono text-xs text-muted-foreground">{c.slug}{c.hasAi ? '' : ' · AI module off'}</span></td>
      <td className="px-3 py-2 text-right tabular-nums">{c.calls}<span className="block text-xs text-muted-foreground">{tok(c.inputTokens)} in · {tok(c.outputTokens)} out</span></td>
      <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{inr(c.costInr)}</td>
      <td className="px-3 py-2 text-right font-semibold tabular-nums">{inr(c.billedInr)}{over && <span className="block text-xs font-medium text-red-600">budget reached</span>}</td>
      <td className={`px-3 py-2 text-right font-semibold tabular-nums ${c.marginInr < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{inr(c.marginInr)}{c.unpriced > 0 && <span className="block text-xs font-normal text-amber-700">{c.unpriced} call(s) of an unpriced model</span>}</td>
      <td className="px-3 py-2 text-right tabular-nums">
        {c.chat ? (
          <>
            <span className="font-medium">{c.chat.quotesCharged} · {inr(c.chat.feesInr)}</span>
            <span className="block text-xs text-muted-foreground">AI {inr(c.chat.aiInr)} (in Billed)</span>
          </>
        ) : c.chatError ? <span className="text-xs text-destructive">not readable</span> : <span className="text-muted-foreground" title="Chat quotations module off">—</span>}
      </td>
      <td className="px-3 py-2 text-right font-semibold tabular-nums">{inr(c.totalToBillInr ?? c.billedInr)}</td>
      <td className="px-3 py-2"><Input aria-label={`${c.name} adjustment %`} type="number" step="0.5" className="w-24" value={adj} onChange={(e) => setAdj(e.target.value)} /></td>
      <td className="px-3 py-2"><Input aria-label={`${c.name} monthly budget`} type="number" min={0} placeholder="No limit" className="w-32" value={cap} onChange={(e) => setCap(e.target.value)} /></td>
      <td className="px-3 py-2 text-right"><Button size="sm" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>Save</Button></td>
    </tr>
  )
}

type Draft = Omit<AiPriceRow, 'model' | 'updatedAt'>
const blank: Draft = { provider: 'claude', inputPerMtok: 0, outputPerMtok: 0, cacheReadPerMtok: 0, cacheWritePerMtok: 0, adjustPct: 0, note: null }

function PriceRow({ p }: { p: AiPriceRow }) {
  const qc = useQueryClient()
  const [d, setD] = useState<Draft>({ provider: p.provider, inputPerMtok: p.inputPerMtok, outputPerMtok: p.outputPerMtok, cacheReadPerMtok: p.cacheReadPerMtok, cacheWritePerMtok: p.cacheWritePerMtok, adjustPct: p.adjustPct, note: p.note })
  useEffect(() => { setD({ provider: p.provider, inputPerMtok: p.inputPerMtok, outputPerMtok: p.outputPerMtok, cacheReadPerMtok: p.cacheReadPerMtok, cacheWritePerMtok: p.cacheWritePerMtok, adjustPct: p.adjustPct, note: p.note }) }, [p])
  const dirty = (['inputPerMtok', 'outputPerMtok', 'cacheReadPerMtok', 'cacheWritePerMtok', 'adjustPct'] as const).some((k) => Number(d[k]) !== p[k])
  const save = useMutation({
    mutationFn: () => platformApi.saveAiPrice(p.model, d),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['platform', 'ai-prices'] }); toast({ title: `${p.model}: saved` }) },
    onError: (e) => toast({ title: 'Not saved', description: errText(e), variant: 'destructive' }),
  })
  const remove = useMutation({
    mutationFn: () => platformApi.removeAiPrice(p.model),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['platform', 'ai-prices'] }) },
    onError: (e) => toast({ title: 'Not removed', description: errText(e), variant: 'destructive' }),
  })
  const num = (k: 'inputPerMtok' | 'outputPerMtok' | 'cacheReadPerMtok' | 'cacheWritePerMtok' | 'adjustPct') => (
    <Input aria-label={`${p.model} ${k}`} type="number" step="any" min={k === 'adjustPct' ? -90 : 0} className="w-24" value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value === '' ? 0 : Number(e.target.value) })} />
  )
  const f = 1 + Number(d.adjustPct) / 100
  return (
    <tr className="align-top">
      <td className="px-3 py-2"><span className="font-mono text-xs font-semibold">{p.model}</span>{p.note && <span className="block max-w-[16rem] text-xs text-muted-foreground">{p.note}</span>}</td>
      <td className="px-3 py-2">{num('inputPerMtok')}</td><td className="px-3 py-2">{num('outputPerMtok')}</td>
      <td className="px-3 py-2">{num('cacheReadPerMtok')}</td><td className="px-3 py-2">{num('cacheWritePerMtok')}</td>
      <td className="px-3 py-2">{num('adjustPct')}</td>
      <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">in {usd(d.inputPerMtok * f)}<br />out {usd(d.outputPerMtok * f)}</td>
      <td className="whitespace-nowrap px-3 py-2 text-right">
        <Button size="sm" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>Save</Button>
        <Button size="icon" variant="ghost" aria-label={`Remove ${p.model}`} title="Remove from the list" disabled={remove.isPending} onClick={() => { void confirmAction(`Remove ${p.model} from the price list? Calls of it are recorded but not billed until it is priced again.`).then((ok) => { if (ok) remove.mutate() }) }}><Trash2 className="h-4 w-4" /></Button>
      </td>
    </tr>
  )
}

/** Chat quotations: the month's fees and chat-quote AI, the total to bill, and the fee per quotation */
function ChatQuotes({ month, totals, loading }: { month: string; totals?: AiUsageMonth['totals']; loading: boolean }) {
  const qc = useQueryClient()
  const fee = useQuery({ queryKey: ['platform', 'chat-quote-fee'], queryFn: () => platformApi.chatQuoteFee() })
  const [value, setValue] = useState('')
  useEffect(() => { if (fee.data) setValue(String(fee.data.feeInr)) }, [fee.data])
  const max = fee.data?.maxFeeInr ?? 100_000
  const n = Number(value)
  const valid = value.trim() !== '' && Number.isFinite(n) && n >= 0 && n <= max
  const save = useMutation({
    mutationFn: () => platformApi.saveChatQuoteFee(n),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['platform', 'chat-quote-fee'] })
      toast({ title: `Quotation fee saved: ${inr(r.feeInr)}`, description: r.feeInr > 0 ? 'Charged on first quotations sent from now on; quotations already charged keep their fee.' : 'Quotations sent from now on are free.' })
    },
    onError: (e) => toast({ title: 'Not saved', description: errText(e), variant: 'destructive' }),
  })
  return (
    <section className="space-y-4 rounded-xl border p-4">
      <div>
        <h2 className="text-sm font-semibold">Chat quotations — {month}</h2>
        <p className="text-xs text-muted-foreground">Companies with the chat quotations module pay the AI they use (already in "Billed" above) plus a fee per quote request, charged once when its first quotation PDF is sent — revisions are free. Bill each company the total by hand.</p>
      </div>
      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-20 w-full" />)}</div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile label="Quotations charged" value={(totals?.quotesCharged ?? 0).toLocaleString('en-IN')} hint="first quotations sent this month" />
          <StatTile label="Quotation fees" value={inr(totals?.feesInr ?? 0)} hint="at the fee of each sending" />
          <StatTile label="Chat-quote AI" value={inr(totals?.chatAiInr ?? 0)} hint={`${totals?.chatAiCalls ?? 0} AI tasks — a part of Billed, not extra`} />
          <StatTile label="Total to bill" value={inr(totals?.totalToBillInr ?? totals?.billedInr ?? 0)} hint="all AI billed + quotation fees" className="border-primary" />
        </div>
      )}
      <div className="space-y-1 border-t pt-4">
        <h3 className="text-sm font-semibold">Fee per quotation</h3>
        {fee.isLoading && <Skeleton className="h-10 w-72" />}
        {fee.isError && (
          <p className="text-sm text-destructive">The fee could not be loaded: {errText(fee.error)} <Button size="sm" variant="outline" onClick={() => void fee.refetch()}>Try again</Button></p>
        )}
        {fee.data && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm">₹</span>
              <Input aria-label="Fee per chat quotation in rupees" type="number" step="1" min={0} max={max} className="w-32" value={value} onChange={(e) => setValue(e.target.value)} />
              <span className="text-sm text-muted-foreground">per quote request{fee.data.isDefault ? ` (default ₹${fee.data.defaultFeeInr})` : ''}</span>
              <Button size="sm" disabled={save.isPending || !valid || n === fee.data.feeInr} onClick={() => save.mutate()}>Save fee</Button>
            </div>
            {!valid && <p className="text-xs text-destructive">Enter ₹0 to ₹{max.toLocaleString('en-IN')} (0 = quotations are free).</p>}
            <p className="text-xs text-muted-foreground">Applies to first quotations sent from now on; a quotation already charged keeps the fee it was charged at.</p>
            <p className="text-xs text-muted-foreground"><b>One-time setup: {inr(fee.data.setupFeeInr)}</b> per company when chat quotations are switched on — bill it by hand; it is not recorded here.</p>
          </>
        )}
      </div>
    </section>
  )
}

export default function AiBilling() {
  const qc = useQueryClient()
  const [month, setMonth] = useState(thisMonth())
  const usage = useQuery({ queryKey: ['platform', 'ai-usage', month], queryFn: () => platformApi.aiUsage(month) })
  const prices = useQuery({ queryKey: ['platform', 'ai-prices'], queryFn: () => platformApi.aiPrices() })
  const [rate, setRate] = useState('')
  useEffect(() => { if (prices.data) setRate(String(prices.data.usdInr)) }, [prices.data])
  const saveRate = useMutation({
    mutationFn: () => platformApi.saveUsdInr(Number(rate)),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['platform', 'ai-prices'] }); toast({ title: 'USD → ₹ rate saved', description: 'Applies to AI calls from now on.' }) },
    onError: (e) => toast({ title: 'Not saved', description: errText(e), variant: 'destructive' }),
  })
  const [newModel, setNewModel] = useState('')
  const add = useMutation({
    mutationFn: () => platformApi.saveAiPrice(newModel.trim(), { ...blank, note: 'Added by hand — set its prices' }),
    onSuccess: () => { setNewModel(''); void qc.invalidateQueries({ queryKey: ['platform', 'ai-prices'] }) },
    onError: (e) => toast({ title: 'Not added', description: errText(e), variant: 'destructive' }),
  })
  const t = usage.data?.totals
  const rateIsDefault = prices.data && prices.data.usdInr === prices.data.defaultUsdInr
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageHeader className="mb-0" title="AI billing" description="Each company is billed for the AI it uses; the margin is our income" />
        <select aria-label="Month" className="h-10 rounded-md border bg-background px-3 text-sm" value={month} onChange={(e) => setMonth(e.target.value)}>
          {monthChoices().map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label="Billed to companies" value={inr(t?.billedInr ?? 0)} note={`${t?.calls ?? 0} AI tasks · ${tok(t?.inputTokens ?? 0)} in / ${tok(t?.outputTokens ?? 0)} out`} />
        <Tile label="Provider charged us" value={inr(t?.costInr ?? 0)} note="at the ₹ rate of each call" />
        <Tile label="AI income (margin)" value={inr(t?.marginInr ?? 0)} note="billed − provider cost" tone="good" />
        <Tile label="USD → ₹ rate" value={`₹${prices.data?.usdInr ?? '…'}`} note={rateIsDefault ? 'default — set today\'s rate below' : 'set by you'} />
      </div>

      <section className="rounded-xl border p-4">
        <h2 className="mb-1 text-sm font-semibold">USD → ₹ rate</h2>
        <p className="mb-3 text-xs text-muted-foreground">The AI provider bills us in US dollars; companies are billed in ₹ at this rate. It applies to AI calls made from now on — earlier calls keep the rate they were billed at.</p>
        <div className="flex items-center gap-2"><span className="text-sm">₹</span><Input aria-label="USD to INR rate" type="number" step="0.01" min={1} className="w-32" value={rate} onChange={(e) => setRate(e.target.value)} />
          <span className="text-sm text-muted-foreground">per US$ 1</span>
          <Button size="sm" disabled={saveRate.isPending || !(Number(rate) > 0) || Number(rate) === prices.data?.usdInr} onClick={() => saveRate.mutate()}>Save rate</Button></div>
      </section>

      <section className="rounded-xl border">
        <h2 className="border-b px-4 py-2 text-sm font-semibold">Companies — {month}</h2>
        <p className="px-4 pt-2 text-xs text-muted-foreground"><b>Adjustment %</b> is added on top of the price list for that company (0 = list price, 20 = 20% more, −10 = a 10% discount). <b>Monthly budget</b> stops its AI tasks for the month once it is used up; empty = no limit.</p>
        <div className="overflow-x-auto"><table className="mt-2 w-full text-sm">
          <thead className="bg-muted/40 text-left"><tr><th className="px-3 py-2">Company</th><th className="px-3 py-2 text-right">Tasks</th><th className="px-3 py-2 text-right">Our cost</th><th className="px-3 py-2 text-right">Billed</th><th className="px-3 py-2 text-right">Margin</th><th className="px-3 py-2 text-right" title="Quotations charged · fees; the chat-quote AI is part of Billed">Chat quotes</th><th className="px-3 py-2 text-right" title="AI billed + quotation fees">Total to bill</th><th className="px-3 py-2">Adjustment %</th><th className="px-3 py-2">Monthly budget ₹</th><th className="px-3 py-2" /></tr></thead>
          <tbody className="divide-y">
            {usage.isLoading && <tr><td colSpan={10} className="p-4 text-muted-foreground">Loading…</td></tr>}
            {usage.isError && <tr><td colSpan={10} className="p-4 text-destructive">The month could not be loaded: {errText(usage.error)} <Button size="sm" variant="outline" onClick={() => void usage.refetch()}>Try again</Button></td></tr>}
            {usage.data?.companies.map((c) => <CompanyRow key={c.id} c={c} month={month} />)}
            {usage.data && !usage.data.companies.length && <tr><td colSpan={10} className="p-4 text-muted-foreground">No active companies.</td></tr>}
          </tbody>
        </table></div>
      </section>

      <ChatQuotes month={month} totals={usage.data?.totals} loading={usage.isLoading} />

      <section className="rounded-xl border">
        <h2 className="border-b px-4 py-2 text-sm font-semibold">Price list — provider cost and what clients pay</h2>
        <p className="px-4 pt-2 text-xs text-muted-foreground">Prices are US$ per million tokens. The first five columns start as the provider's published prices (what we pay). <b>Adjustment %</b> is what you add or take off for clients on that model; "Clients pay" shows the result. A model that is not listed here is recorded but billed nothing — add it when you switch models.</p>
        <div className="overflow-x-auto"><table className="mt-2 w-full text-sm">
          <thead className="bg-muted/40 text-left"><tr><th className="px-3 py-2">Model</th><th className="px-3 py-2">Input</th><th className="px-3 py-2">Output</th><th className="px-3 py-2">Cache read</th><th className="px-3 py-2">Cache write</th><th className="px-3 py-2">Adjust %</th><th className="px-3 py-2">Clients pay / M tokens</th><th className="px-3 py-2" /></tr></thead>
          <tbody className="divide-y">
            {prices.data?.prices.map((p) => <PriceRow key={p.model} p={p} />)}
          </tbody>
        </table></div>
        <div className="flex flex-wrap items-center gap-2 border-t p-3">
          <Input aria-label="New model id" className="w-72" placeholder="Model id, e.g. claude-opus-5-5" value={newModel} onChange={(e) => setNewModel(e.target.value)} />
          <Button size="sm" variant="outline" disabled={add.isPending || newModel.trim().length < 2} onClick={() => add.mutate()}>Add model</Button>
        </div>
      </section>
    </div>
  )
}
