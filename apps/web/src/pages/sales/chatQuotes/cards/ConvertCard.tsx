// Step 6: a won quote becomes a real item (docs/chat-quotes.md). Only on WON requests. The form is the one of Sales →
// Quote items → Convert to item (whose material, whose customer); the result says what came along — the drawing
// with its approved dimensions, the master tools put on the routing — and lists the tools the toolroom has to add
// (they are never made here). Afterwards the card only says which item the request became.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { AlertTriangle, CheckCircle2, Loader2, PackagePlus, Wrench } from 'lucide-react'
import { SectionCard } from '@/components/shared/SectionCard'
import { FormField } from '@/components/shared/FormField'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { DataTable } from '@/components/shared/DataTable'
import { StatTile } from '@/components/shared/StatTile'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import {
  chatQuotesConvertApi, type ChatQuoteConvertResult, type ChatQuoteConvertStatus, type ChatQuoteItemType, type ChatQuoteToolroomTool,
} from '@/lib/api'
import { errorText } from '@/lib/errors'
import { usePermissions } from '@/hooks/usePermissions'
import type { ChatQuoteCardProps } from './cardProps'

const REASON: Record<ChatQuoteToolroomTool['reason'], string> = {
  NO_CODE: 'Not in the tool master — add it',
  TOOL_NOT_IN_MASTER: 'Code not in the tool master — add it',
  INSERT_NOT_IN_MASTER: 'Insert not in the insert master — add it',
  STEP_NOT_FOUND: 'In the master, step not in the routing — add on the routing',
}

const toolColumns: ColumnDef<ChatQuoteToolroomTool>[] = [
  { accessorKey: 'step', header: 'Step' },
  {
    accessorKey: 'name', header: 'Tool',
    cell: ({ row }) => (
      <div className="min-w-0">
        <p className="font-medium">{row.original.name}</p>
        <p className="text-xs text-muted-foreground">{[row.original.toolType, row.original.specification].filter(Boolean).join(' · ')}</p>
      </div>
    ),
  },
  {
    id: 'codes', header: 'Code / insert', meta: { label: 'Code / insert' },
    accessorFn: (t) => [t.toolCode, t.insertCode, t.insertGrade].filter(Boolean).join(' · '),
    cell: ({ getValue }) => <span className="font-mono text-xs">{String(getValue() || '-')}</span>,
  },
  { accessorKey: 'quantity', header: 'Qty', cell: ({ row }) => <span className="tabular-nums">{row.original.quantity}</span> },
  { id: 'reason', header: 'To do', meta: { label: 'To do' }, accessorFn: (t) => REASON[t.reason] },
]

/** The tools the shop has to add itself: a read-only list with the way to the tool master */
function ToolroomList({ tools, title, hint }: { tools: ChatQuoteToolroomTool[]; title: string; hint: string }) {
  if (!tools.length) return null
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-semibold"><Wrench className="h-4 w-4 text-muted-foreground" aria-hidden="true" />{title}</p>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
        <Link to="/master/tools" className="whitespace-nowrap text-sm font-medium text-primary hover:underline">Open Master → Tools</Link>
      </div>
      <DataTable tableId="chat-quote-toolroom" columns={toolColumns} data={tools} searchable={false} emptyMessage="Nothing to add." />
    </div>
  )
}

/** Which item the request became, with what came along (right after Convert: the full result) */
function Converted({ status, result }: { status: ChatQuoteConvertStatus | undefined; result: ChatQuoteConvertResult | null }) {
  const item = result ? { itemId: result.itemId, itemCode: result.itemCode, itemName: result.itemName } : status?.converted
  if (!item) return null
  const toolroom = result ? result.toolroom : status?.toolroom ?? []
  return (
    <div className="space-y-4">
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        Converted to
        <Link to={`/master/items/${item.itemId}`} className="font-mono font-semibold text-primary hover:underline">{item.itemCode}</Link>
        <span className="min-w-0 truncate text-muted-foreground" title={item.itemName}>{item.itemName}</span>
      </p>
      {result && (
        <div className="grid gap-3 sm:grid-cols-3">
          <StatTile label="Drawing" value={result.drawing ? result.drawing.drawingNo : 'Not attached'} unit={result.drawing ? `Rev ${result.drawing.revision}` : undefined}
            tone={result.drawing ? 'neutral' : 'warning'} hint={result.drawing?.model && !result.drawing.modelOnly ? 'With its 3D model' : result.drawing?.modelOnly ? '3D model only' : undefined} />
          <StatTile label="Dimensions copied" value={result.drawing?.dimensions ?? 0} unit="approved" />
          <StatTile label="Tools put on the routing" value={result.toolsLinked} unit={toolroom.length ? `${toolroom.length} to add` : undefined} tone={toolroom.length ? 'warning' : 'neutral'} />
        </div>
      )}
      {result?.notes.map((n) => (
        <p key={n} className="flex items-start gap-2 text-sm text-muted-foreground"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{n}</p>
      ))}
      <p className="text-sm text-muted-foreground">
        The routing is a draft: open the item to check the drawing, approve the routing and release it. This request stays as it is, read-only.
      </p>
      <ToolroomList tools={toolroom} title="For the toolroom to add"
        hint="These tools of the routing plan are not in the tool master, so they were not made here. Add them, then put them on the routing step." />
      {result && (
        <ToolroomList tools={result.unattached} title="Put on the routing by hand"
          hint="These tools are in the master, but their step of the plan is not in the routing." />
      )}
    </div>
  )
}

export function ConvertCard({ request, canEdit, onChanged }: ChatQuoteCardProps) {
  const { can } = usePermissions()
  const won = request.status === 'WON'
  const { data: status, isLoading, error, refetch } = useQuery({
    queryKey: ['chat-quote-convert', request.id],
    queryFn: () => chatQuotesConvertApi.convertStatus(request.id),
    enabled: won,
  })
  const [result, setResult] = useState<ChatQuoteConvertResult | null>(null)
  const [itemType, setItemType] = useState<ChatQuoteItemType | null>(null)
  const [who, setWho] = useState<'quote' | 'new' | 'pick' | null>(null)
  const [picked, setPicked] = useState('')

  const type = itemType ?? status?.suggestedItemType ?? 'JOB_WORK'
  const customer = who ?? (status?.quote?.customerId ? 'quote' : 'new')
  const convert = useMutation({
    mutationFn: () => chatQuotesConvertApi.convert(request.id, {
      itemType: type,
      customerId: customer === 'quote' ? status?.quote?.customerId ?? null : customer === 'pick' ? picked || null : null,
      newCustomer: customer === 'new',
    }),
    onSuccess: (r) => {
      setResult(r)
      toast({
        title: `Item ${r.itemCode} made`,
        description: r.notes.length ? 'Some parts need doing by hand — see the card.' : 'With the drawing and the routing draft. Approve the routing on the item.',
      })
      void refetch()
      onChanged()
    },
    onError: (e) => toast({ title: 'Not converted', description: errorText(e), variant: 'destructive' }),
  })

  if (!won) return null

  return (
    <SectionCard title="Convert to item" icon={PackagePlus}
      description="The quote is won: make the part a real item — customer, item, its drawing and a draft routing with the tools the shop has.">
      {isLoading && (
        <div className="space-y-3" aria-label="Loading">
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-1/2" />
        </div>
      )}
      {error && !isLoading && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-destructive">
          {errorText(error) ?? 'Could not load the convert status.'}
          <Button variant="outline" size="sm" onClick={() => void refetch()}>Try again</Button>
        </p>
      )}
      {status && (status.converted || result) && <Converted status={status} result={result} />}
      {status && !status.converted && !result && status.why && <p className="text-sm text-muted-foreground">{status.why}</p>}
      {status && status.canConvert && !result && !(canEdit && can('items.edit')) && (
        <p className="text-sm text-muted-foreground">Someone with the rights to work on chat quotes and to make items converts it.</p>
      )}
      {status && status.canConvert && !result && canEdit && can('items.edit') && (
        <div className="space-y-5">
          <div className="grid gap-5 lg:grid-cols-2">
            <FormField label="Whose material">
              <Select value={type} onValueChange={(v) => setItemType(v as ChatQuoteItemType)}>
                <SelectTrigger aria-label="Item type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="JOB_WORK">Job work — the customer sends the material</SelectItem>
                  <SelectItem value="IN_HOUSE">In-house — we buy the material and sell the part</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Customer">
              <div className="space-y-2 text-sm" role="radiogroup" aria-label="Customer">
                {status.quote?.customerId && (
                  <label className="flex items-center gap-2"><input type="radio" name="convert-customer" checked={customer === 'quote'} onChange={() => setWho('quote')} />{status.quote.customerName ?? "The quote's customer"}</label>
                )}
                <label className="flex items-center gap-2">
                  <input type="radio" name="convert-customer" checked={customer === 'new'} onChange={() => setWho('new')} />
                  <span className="min-w-0">Make a new customer: <b>{status.quote?.leadName ?? request.customerName}</b></span>
                </label>
                <label className="flex items-center gap-2"><input type="radio" name="convert-customer" checked={customer === 'pick'} onChange={() => setWho('pick')} />An existing customer</label>
                {customer === 'pick' && <CustomerCombobox value={picked} onChange={setPicked} addNew />}
              </div>
            </FormField>
          </div>
          <div className="rounded-md bg-muted p-3 text-sm">
            <p className="mb-1 font-medium">What comes along</p>
            <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
              <li>{status.brings.drawing ? <>The 2D drawing <b className="text-foreground">{status.brings.drawing}</b> as drawing {status.brings.drawingNo}</> : 'No 2D drawing was sent'}{status.brings.model ? <>, with the 3D model <b className="text-foreground">{status.brings.model}</b></> : null} (copied — the request keeps its files)</li>
              <li>{status.brings.approvedDimensions ? `${status.brings.approvedDimensions} approved dimension(s)` : 'No approved dimensions (the drawing reading is not approved)'}</li>
              <li>{status.brings.planSteps ? `The tools of the ${status.brings.planSteps}-step routing plan that are in the tool master` : 'No routing plan: the routing gets the quote part\'s steps only'}</li>
              {status.toolroom.length > 0 && <li>{status.toolroom.length} tool(s) of the plan are not in the masters — listed for the toolroom, never made here</li>}
            </ul>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => convert.mutate()} disabled={convert.isPending || (customer === 'pick' && !picked)}>
              {convert.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PackagePlus className="mr-2 h-4 w-4" />}
              {convert.isPending ? 'Making…' : 'Make the item'}
            </Button>
            {status.quote && <Badge variant="outline">From {status.quote.quoteNo}</Badge>}
          </div>
        </div>
      )}
    </SectionCard>
  )
}
