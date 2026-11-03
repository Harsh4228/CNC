import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Scale, Factory, HandCoins, Wallet, Plus } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { KPICard } from '@/components/shared/KPICard'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { usePermissions } from '@/hooks/usePermissions'
import { scrapApi } from '@/lib/api'
import { formatCurrency } from '@/lib/utils'
import { AdjustScrapDialog } from './AdjustScrapDialog'
import { kg } from './scrapUi'

type TypeRow = {
  id: string; code: string; name: string; ratePerKg: number | null; isActive: boolean
  onHandKg: number; producedKg: number; soldKg: number; soldAmount: number; avgSoldRate: number | null; stockValue: number | null
}
type Stock = { types: TypeRow[]; totals: { onHandKg: number; producedKg: number; soldKg: number; soldAmount: number; stockValue: number } }

/** What scrap is in the store now, what has been made and what has been sold — by scrap type. */
export default function ScrapStock() {
  const navigate = useNavigate()
  const { can } = usePermissions()
  const [adjusting, setAdjusting] = useState<TypeRow | null>(null)
  const { data, isLoading } = useQuery<Stock>({ queryKey: ['scrap-stock'], queryFn: scrapApi.getStock })
  const t = data?.totals

  return (
    <div className="space-y-6">
      <PageHeader
        title="Scrap Stock"
        description="Scrap in the store, what was produced and what was sold"
        breadcrumbs={[{ label: 'Scrap' }, { label: 'Stock' }]}
        actions={can('scrap.sell') && <Button onClick={() => navigate('/scrap/sales')}><HandCoins className="mr-2 h-4 w-4" />Sell Scrap</Button>}
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KPICard title="In store now" value={kg(t?.onHandKg ?? 0)} icon={Scale} color="blue" />
        <KPICard title="Produced (all time)" value={kg(t?.producedKg ?? 0)} icon={Factory} color="green" />
        <KPICard title="Sold" value={kg(t?.soldKg ?? 0)} icon={HandCoins} color="yellow" />
        <KPICard title="Sale value" value={formatCurrency(t?.soldAmount ?? 0)} icon={Wallet} color="green" />
      </div>

      <div className="rounded-lg border">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <p className="font-medium">By scrap type</p>
          {t && t.stockValue > 0 && <p className="text-sm text-muted-foreground">Stock worth about <b className="text-foreground">{formatCurrency(t.stockValue)}</b> at the type prices</p>}
        </div>
        {isLoading ? (
          <MachineLoader label="Loading scrap stock..." />
        ) : !data?.types.length ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            <p>No scrap types yet.</p>
            <Button className="mt-3" variant="outline" onClick={() => navigate('/scrap/types')}><Plus className="mr-2 h-4 w-4" />Add a scrap type</Button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="px-4 py-2 font-medium">Scrap type</th>
                  <th className="px-4 py-2 text-right font-medium">Type price</th>
                  <th className="px-4 py-2 text-right font-medium">In store</th>
                  <th className="px-4 py-2 text-right font-medium">Produced</th>
                  <th className="px-4 py-2 text-right font-medium">Sold</th>
                  <th className="px-4 py-2 text-right font-medium">Sold for</th>
                  <th className="px-4 py-2 text-right font-medium">Avg sold ₹/kg</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.types.map((r) => (
                  <tr key={r.id} className={r.isActive ? '' : 'opacity-60'}>
                    <td className="px-4 py-3">
                      <p className="font-medium">{r.name}{!r.isActive && <Badge variant="outline" className="ml-2 text-xs">Inactive</Badge>}</p>
                      <p className="font-mono text-xs text-muted-foreground">{r.code}</p>
                    </td>
                    <td className="px-4 py-3 text-right">{r.ratePerKg === null ? '-' : `${formatCurrency(r.ratePerKg)}/kg`}</td>
                    <td className="px-4 py-3 text-right text-base font-semibold">{kg(r.onHandKg)}</td>
                    <td className="px-4 py-3 text-right">{kg(r.producedKg)}</td>
                    <td className="px-4 py-3 text-right">{kg(r.soldKg)}</td>
                    <td className="px-4 py-3 text-right">{formatCurrency(r.soldAmount)}</td>
                    <td className="px-4 py-3 text-right">{r.avgSoldRate === null ? '-' : formatCurrency(r.avgSoldRate)}</td>
                    <td className="px-4 py-3 text-right">
                      {can('scrap.manage') && <Button variant="ghost" size="sm" onClick={() => setAdjusting(r)}>Adjust</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <AdjustScrapDialog type={adjusting} onClose={() => setAdjusting(null)} />
    </div>
  )
}
