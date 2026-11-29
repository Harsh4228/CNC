// Master → Outside work. The item's routing is ideal (every setup in the shop); when a lot comes, this screen decides
// per setup where THIS lot is done — in the shop or at a vendor — from the numbers: shop hours and cost for the lot,
// how busy the machines are, and each vendor's price and days.
//   Plan a lot      one work order: shop vs vendors per setup, choose, see what the plan costs
//   Vendor rates    one item: the vendors of each setup (₹ / pc, days) and the default for new lots
import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@/components/shared/PageHeader'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { masterApi } from '@/lib/api'
import { SearchPicker } from './routing/SearchPicker'
import { ItemOutsidePanel } from './ItemOutsidePanel'
import { LotPlan } from './outside/LotPlan'

interface Wo { id: string; woNo: string; lotNo: string | null; status: string; qty: number; itemId: string; itemCode: string; itemName: string }

export default function OutsideWork() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'rates' ? 'rates' : 'plan'
  const woId = params.get('wo') ?? ''
  const itemId = params.get('item') ?? ''
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k) }
    setParams(next, { replace: true })
  }
  const { data: wos = [] } = useQuery<Wo[]>({ queryKey: ['outside-work-orders'], queryFn: () => masterApi.outsideWorkOrders() })
  const woOptions = useMemo(() => wos.map(w => ({
    value: w.id, label: `${w.woNo}${w.lotNo ? ` · lot ${w.lotNo}` : ''} · ${w.itemCode}`, sub: `${w.itemName} · ${w.qty} pcs · ${w.status.replace('_', ' ').toLowerCase()}`,
  })), [wos])

  return (
    <div className="space-y-4">
      <PageHeader title="Outside work" description="For each lot: which setups your shop does and which a vendor does — by machine load, time and profit"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Outside work' }]} />
      <Tabs value={tab} onValueChange={v => set({ tab: v === 'rates' ? 'rates' : null })}>
        <TabsList>
          <TabsTrigger value="plan">Plan a lot</TabsTrigger>
          <TabsTrigger value="rates">Vendor rates</TabsTrigger>
        </TabsList>

        <TabsContent value="plan" className="mt-4 space-y-4">
          <div className="max-w-xl">
            <SearchPicker ariaLabel="Work order" value={woId} options={woOptions} placeholder="Choose the work order / lot…"
              emptyText="No open work order" onChange={v => set({ wo: v || null })} />
          </div>
          {woId
            ? <LotPlan key={woId} woId={woId} onGoToRates={() => {
                const wo = wos.find(w => w.id === woId)
                set({ tab: 'rates', item: wo?.itemId ?? null })
              }} />
            : <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">Choose an open work order to plan where each setup of its lot is done.</p>}
        </TabsContent>

        <TabsContent value="rates" className="mt-4 space-y-4">
          <div className="max-w-md">
            <ItemCombobox value={itemId} placeholder="Choose the item…" onChange={(id) => set({ item: id || null })} />
          </div>
          {itemId
            ? <ItemOutsidePanel key={itemId} itemId={itemId} />
            : <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">Choose an item to enter what vendors ask for its setups.</p>}
        </TabsContent>
      </Tabs>
    </div>
  )
}
