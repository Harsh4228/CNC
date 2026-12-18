// Sales → Quote Items: the rough quotations made for leads (temporary parts, not in the item master).
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Plus, Search } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { salesApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'

interface Row { id: string; quoteNo: string; leadName: string; customerName: string | null; itemName: string; partNo: string | null; qty: number; price: number; total: number; status: string; createdAt: string; steps: number }
const money = (v: number) => `₹${(Number(v) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`

export default function QuickQuotes() {
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const [search, setSearch] = useState('')
  useEffect(() => { const t = setTimeout(() => setSearch(text.trim()), 300); return () => clearTimeout(t) }, [text])
  const [page, setPage] = useState(1)
  useEffect(() => setPage(1), [search])
  const { data, isLoading, error, refetch } = useQuery<{ rows: Row[]; total: number; page: number; pageSize: number }>({ queryKey: ['quick-quotes', search, page], queryFn: () => salesApi.getQuickQuotes(search || undefined, page), placeholderData: (prev) => prev })
  const rows = data?.rows ?? []
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 25)))
  return (
    <div className="space-y-4">
      <PageHeader title="Quick Quote" description="Rough quotations for leads in minutes: a temporary part, its steps on machines, the price from the machine rates"
        breadcrumbs={[{ label: 'Quick Quote' }]}
        actions={<Button onClick={() => navigate('/sales/quick-quotes/new')}><Plus className="mr-2 h-4 w-4" />New quote item</Button>} />
      <div className="relative w-full max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Quote no., lead, part…" className="pl-9" aria-label="Search quote items" />
      </div>
      {isLoading ? <MachineLoader label="Loading…" /> : error ? <p className="text-sm text-destructive">Could not load the quote items. <Button variant="outline" size="sm" onClick={() => void refetch()}>Try again</Button></p> : !rows.length ? (
        <p className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">No quote item yet. A lead asks for a price? Press New quote item.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-xs text-muted-foreground">
              <tr><th className="px-3 py-2 text-left font-medium">Quote</th><th className="px-3 py-2 text-left font-medium">Lead</th><th className="px-3 py-2 text-left font-medium">Part</th>
                <th className="px-3 py-2 text-right font-medium">Qty</th><th className="px-3 py-2 text-right font-medium">Price / pc</th><th className="px-3 py-2 text-right font-medium">Total</th><th className="px-3 py-2 text-left font-medium">Status</th></tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.id} className="cursor-pointer hover:bg-muted/40" onClick={() => navigate(`/sales/quick-quotes/${r.id}`)}>
                  <td className="px-3 py-2"><Link to={`/sales/quick-quotes/${r.id}`} className="font-mono font-semibold text-primary hover:underline" onClick={(e) => e.stopPropagation()}>{r.quoteNo}</Link><p className="text-xs text-muted-foreground">{formatDate(r.createdAt)}</p></td>
                  <td className="px-3 py-2 font-medium">{r.customerName ?? r.leadName}</td>
                  <td className="px-3 py-2">{r.itemName}{r.partNo ? <span className="ml-1 font-mono text-xs text-muted-foreground">{r.partNo}</span> : null}<p className="text-xs text-muted-foreground">{r.steps} step{r.steps === 1 ? '' : 's'}</p></td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.qty}</td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">{money(r.price)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(r.total)}</td>
                  <td className="px-3 py-2"><StatusBadge status={r.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="flex flex-wrap items-center justify-end gap-2 text-sm">
          <span className="text-muted-foreground">Page {page} of {pages} ({data?.total} quote items)</span>
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
    </div>
  )
}
