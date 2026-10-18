import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@/components/shared/PageHeader'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { Badge } from '@/components/ui/badge'
import { storesApi } from '@/lib/api'
import { formatQty } from '@/lib/utils'

type Line = {
  itemId: string; itemCode: string; itemName: string; unit: string
  received: number; issued: number; onHand: number; lots: number; oldestDays: number | null
}

/** What one customer has sent for job work: received, taken into production, and still on the shelf. */
export default function CustomerItems() {
  const [customerId, setCustomerId] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['customer-item-ledger', customerId],
    queryFn: () => storesApi.getCustomerItemLedger(customerId),
    enabled: !!customerId,
  })
  const lines: Line[] = data?.lines ?? []

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customer Items"
        description="Items customers sent for job work: received, machined and left"
        breadcrumbs={[{ label: 'Stores' }, { label: 'Customer Items' }]}
        actions={<div className="w-72"><CustomerCombobox value={customerId} onChange={setCustomerId} /></div>}
      />

      {!customerId ? (
        <p className="rounded-md border p-6 text-center text-sm text-muted-foreground">Select a customer to see their items.</p>
      ) : isLoading ? (
        <p className="p-6 text-center text-sm text-muted-foreground">Loading...</p>
      ) : lines.length === 0 ? (
        <p className="rounded-md border p-6 text-center text-sm text-muted-foreground">Nothing received from {data?.customer?.name ?? 'this customer'} yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th className="px-4 py-2 font-medium">Item</th>
                <th className="px-4 py-2 text-right font-medium">Received</th>
                <th className="px-4 py-2 text-right font-medium">Taken to production</th>
                <th className="px-4 py-2 text-right font-medium">On shelf</th>
                <th className="px-4 py-2 text-right font-medium">Oldest lot</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {lines.map((l) => (
                <tr key={l.itemId}>
                  <td className="px-4 py-2"><p className="font-medium">{l.itemName}</p><p className="font-mono text-xs text-muted-foreground">{l.itemCode}</p></td>
                  <td className="px-4 py-2 text-right">{formatQty(l.received, l.unit)}</td>
                  <td className="px-4 py-2 text-right">{formatQty(l.issued, l.unit)}</td>
                  <td className="px-4 py-2 text-right font-semibold">{formatQty(l.onHand, l.unit)}</td>
                  <td className="px-4 py-2 text-right">
                    {l.oldestDays === null ? '-' : <Badge variant={l.oldestDays > 90 ? 'warning' : 'outline'} className="whitespace-nowrap text-xs">{l.oldestDays} days</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
