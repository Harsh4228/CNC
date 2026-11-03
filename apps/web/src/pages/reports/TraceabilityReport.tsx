import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Search, Package, ChevronRight, Truck, User, Cpu } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { qualityApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'

interface TraceNode {
  type: 'material_lot' | 'job_card' | 'finished_goods' | 'dispatch' | 'customer'
  id: string
  title: string
  subtitle: string
  details: Record<string, string>
  children?: TraceNode[]
}

function TraceNodeCard({ node, depth = 0 }: { node: TraceNode; depth?: number }) {
  const icons: Record<string, React.ComponentType<any>> = {
    material_lot: Package,
    job_card: Cpu,
    finished_goods: Package,
    dispatch: Truck,
    customer: User,
  }
  const colors: Record<string, string> = {
    material_lot: 'border-blue-300 bg-blue-50',
    job_card: 'border-purple-300 bg-purple-50',
    finished_goods: 'border-green-300 bg-green-50',
    dispatch: 'border-orange-300 bg-orange-50',
    customer: 'border-gray-300 bg-gray-50',
  }
  const Icon = icons[node.type] || Package

  return (
    <div className={`ml-${depth * 6}`}>
      <div className={`rounded-lg border p-4 ${colors[node.type] || 'border-gray-200'}`}>
        <div className="flex items-start gap-3">
          <div className="rounded-full bg-card p-2 shadow-sm">
            <Icon className="h-5 w-5 text-muted-foreground" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-sm">{node.title}</span>
              <Badge variant="outline" className="text-xs">{node.type.replace('_', ' ').toUpperCase()}</Badge>
            </div>
            <div className="text-sm text-muted-foreground">{node.subtitle}</div>
            <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
              {Object.entries(node.details).map(([k, v]) => (
                <div key={k} className="text-xs">
                  <span className="text-muted-foreground">{k}: </span>
                  <span className="font-medium">{v}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      {node.children && node.children.length > 0 && (
        <div className="ml-8 mt-1 space-y-1">
          {node.children.map((child, i) => (
            <div key={i}>
              <div className="flex items-center gap-1 text-muted-foreground py-1">
                <ChevronRight className="h-4 w-4" />
                <span className="text-xs">leads to</span>
              </div>
              <TraceNodeCard node={child} depth={0} />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export default function TraceabilityReport() {
  const [searchTerm, setSearchTerm] = useState('')
  const [searchType, setSearchType] = useState<'lot' | 'so' | 'jc'>('lot')
  const [submitted, setSubmitted] = useState('')

  const { data, isLoading, error } = useQuery({
    queryKey: ['traceability', submitted, searchType],
    queryFn: () => qualityApi.getTraceability({ search: submitted, type: searchType }),
    enabled: !!submitted,
  })

  const handleSearch = () => {
    if (searchTerm.trim()) setSubmitted(searchTerm.trim())
  }

  const traceTree: TraceNode | null = data?.trace || null

  return (
    <div className="space-y-6">
      <PageHeader
        title="Traceability Report"
        description="Trace from finished part back to material lot, vendor, operator, machine, and date — or forward from a lot to all parts made with it"
      />

      <Card>
        <CardContent className="pt-6">
          <div className="space-y-4">
            <div className="flex gap-2">
              {(['lot', 'so', 'jc'] as const).map((t) => (
                <Button
                  key={t}
                  variant={searchType === t ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setSearchType(t)}
                >
                  {t === 'lot' ? 'Material Lot #' : t === 'so' ? 'Sales Order #' : 'Job Card #'}
                </Button>
              ))}
            </div>
            <div className="flex gap-2">
              <Input
                placeholder={
                  searchType === 'lot' ? 'Enter material lot number (e.g., LOT-2024-001)' :
                  searchType === 'so' ? 'Enter sales order number (e.g., SO-00001)' :
                  'Enter job card number (e.g., JC-000001)'
                }
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                className="max-w-md"
              />
              <Button onClick={handleSearch} disabled={isLoading}>
                <Search className="mr-2 h-4 w-4" />
                {isLoading ? 'Searching...' : 'Trace'}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Enter any identifier to trace the complete manufacturing chain. The result shows the full path from raw material vendor through machine, operator, date, and final delivery to customer.
            </p>
          </div>
        </CardContent>
      </Card>

      {error && (
        <Card className="border-red-300 bg-red-50">
          <CardContent className="pt-4 text-sm text-red-700">
            No trace found for "{submitted}". Check the number and try again.
          </CardContent>
        </Card>
      )}

      {traceTree && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Search className="h-5 w-5" />
              Trace Result for: <code className="bg-muted px-2 py-0.5 rounded text-sm">{submitted}</code>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              <TraceNodeCard node={traceTree} />
            </div>
          </CardContent>
        </Card>
      )}

      {!submitted && (
        <Card className="border-dashed">
          <CardContent className="pt-8 pb-8 text-center text-muted-foreground">
            <Search className="h-12 w-12 mx-auto mb-3 opacity-20" />
            <p className="font-medium">Enter a lot number, sales order, or job card above to trace</p>
            <p className="text-sm mt-1">The trace will show: Material Lot (Vendor/GRN) → Job Card (Machine + Operator + Date) → Finished Goods → Dispatch → Customer</p>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
