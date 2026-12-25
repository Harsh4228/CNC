// Finance → Tally export: one XML file of a period's sales invoices, credit notes, payments received, debit notes,
// vendor bills (purchases) and money paid out (and the customer / vendor ledgers) to import in Tally (Gateway of
// Tally → Import → Vouchers). The ledger names
// must match the company's Tally; they are remembered after the first export.
import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { FormField } from '@/components/shared/FormField'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from '@/components/ui/use-toast'
import { financeApi } from '@/lib/api'
import { DateInput } from '@/components/ui/date-input'

const LEDGER_LABELS = {
  sales: 'Sales', outputCgst: 'Output CGST', outputSgst: 'Output SGST', outputIgst: 'Output IGST',
  purchase: 'Purchase (vendor bills, debit notes)', inputCgst: 'Input CGST', inputSgst: 'Input SGST', inputIgst: 'Input IGST',
  bank: 'Bank (money in and out)', cash: 'Cash (cash payments)', roundOff: 'Round off (vendor bills)',
} as const
type LedgerKey = keyof typeof LEDGER_LABELS
const VOUCHER_LABELS = {
  sales: 'Sales voucher type', creditNote: 'Credit note voucher type', debitNote: 'Debit note voucher type', receipt: 'Receipt voucher type',
  purchase: 'Purchase voucher type', payment: 'Payment voucher type',
} as const
const DEFAULT_VOUCHER_TYPES: Record<keyof typeof VOUCHER_LABELS, string> = {
  sales: 'Sales', creditNote: 'Credit Note', debitNote: 'Debit Note', receipt: 'Receipt', purchase: 'Purchase', payment: 'Payment',
}
type VoucherKey = keyof typeof VOUCHER_LABELS
type VoucherTypes = Record<VoucherKey, string>
type Ledgers = Record<LedgerKey, string>
const INCLUDE = {
  sales: 'Sales invoices', creditNotes: 'Credit notes (issued)', receipts: 'Payments received',
  debitNotes: 'Debit notes to vendors (issued)', purchases: 'Vendor bills (purchases)',
  payments: 'Money paid out: to vendors, credit refunded to customers (and vendors paying us back)',
  parties: 'Customer and vendor ledgers (first import, or new parties)',
} as const
type IncludeKey = keyof typeof INCLUDE

const monthStart = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01` }
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

/** Errors of a file download come back as a Blob: read the server's message out of it */
const blobMessage = async (e: unknown) => {
  const data = (e as { response?: { data?: unknown } })?.response?.data
  if (data instanceof Blob) {
    try { return (JSON.parse(await data.text()) as { message?: string }).message ?? 'Export failed' } catch { return 'Export failed' }
  }
  return e instanceof Error ? e.message : 'Export failed'
}

export default function TallyExport() {
  const [fromDate, setFromDate] = useState(monthStart)
  const [toDate, setToDate] = useState(today)
  const [include, setInclude] = useState<Record<IncludeKey, boolean>>({ sales: true, creditNotes: true, receipts: true, debitNotes: true, purchases: true, payments: true, parties: false })
  const [ledgers, setLedgers] = useState<Ledgers | null>(null)
  const [voucherTypes, setVoucherTypes] = useState<VoucherTypes | null>(null)

  const saved = useQuery<Ledgers & { voucherTypes?: VoucherTypes }>({ queryKey: ['tally-ledgers'], queryFn: () => financeApi.getTallyLedgers() })
  useEffect(() => {
    if (saved.data && !ledgers) {
      const { voucherTypes: vt, ...names } = saved.data
      setLedgers(names as Ledgers)
      setVoucherTypes({ ...DEFAULT_VOUCHER_TYPES, ...(vt ?? {}) })
    }
  }, [saved.data, ledgers])

  const run = useMutation({
    mutationFn: () => financeApi.exportTally({ fromDate, toDate, include, ledgers, voucherTypes }),
    onSuccess: ({ blob, vouchers }) => {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `tally-${fromDate}-to-${toDate}.xml`
      a.click()
      URL.revokeObjectURL(a.href)
      toast({ title: vouchers ? `${vouchers} vouchers exported` : 'Nothing in this period', description: vouchers ? 'In Tally: Gateway of Tally → Import → Vouchers, pick this file.' : 'The file is empty: check the dates.' })
    },
    onError: async (e) => toast({ title: 'Export failed', description: await blobMessage(e), variant: 'destructive' }),
  })
  const nothing = !Object.entries(include).some(([k, v]) => v && k !== 'parties')
  const blankLedger = (!!ledgers && Object.values(ledgers).some(v => !v.trim())) || (!!voucherTypes && Object.values(voucherTypes).some(v => !v.trim()))

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tally Export"
        description="Take a period's invoices, credit notes, payments and debit notes into Tally as ready vouchers"
        breadcrumbs={[{ label: 'Finance' }, { label: 'Tally Export' }]}
      />
      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">Period and vouchers</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <FormField label="From" required><DateInput value={fromDate} onChange={(e) => setFromDate(e.target.value)} /></FormField>
            <FormField label="To" required><DateInput value={toDate} onChange={(e) => setToDate(e.target.value)} /></FormField>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(Object.keys(INCLUDE) as IncludeKey[]).map(k => (
              <label key={k} className="flex cursor-pointer items-center gap-2 text-sm">
                <Checkbox checked={include[k]} onCheckedChange={(v) => setInclude(i => ({ ...i, [k]: v === true }))} />
                {INCLUDE[k]}
              </label>
            ))}
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Ledger names in your Tally</CardTitle>
          <CardDescription>Type them exactly as they are in Tally (they must already exist there). They are remembered for the next export.</CardDescription>
        </CardHeader>
        <CardContent>
          {saved.isLoading && <MachineLoader label="Loading…" size="sm" />}
          {saved.error && <p role="alert" className="text-sm text-destructive">Could not load the saved names. <Button variant="link" className="h-auto p-0" onClick={() => { void saved.refetch() }}>Try again</Button></p>}
          {ledgers && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {(Object.keys(LEDGER_LABELS) as LedgerKey[]).map(k => (
                <FormField key={k} label={LEDGER_LABELS[k]}>
                  <Input value={ledgers[k]} maxLength={100} onChange={(e) => setLedgers(l => (l ? { ...l, [k]: e.target.value } : l))} />
                </FormField>
              ))}
              {voucherTypes && (Object.keys(VOUCHER_LABELS) as VoucherKey[]).map(k => (
                <FormField key={k} label={VOUCHER_LABELS[k]} hint="As named in your Tally">
                  <Input value={voucherTypes[k]} maxLength={100} onChange={(e) => setVoucherTypes(v => (v ? { ...v, [k]: e.target.value } : v))} />
                </FormField>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      <div className="flex flex-wrap items-center justify-end gap-3">
        {nothing && <p className="text-sm text-muted-foreground">Tick at least one kind of voucher.</p>}
        {blankLedger && <p className="text-sm text-destructive">Every ledger needs a name.</p>}
        <Button onClick={() => run.mutate()} disabled={run.isPending || nothing || blankLedger || !ledgers || !fromDate || !toDate}>
          <Download className="mr-2 h-4 w-4" />{run.isPending ? 'Preparing…' : 'Download Tally file'}
        </Button>
      </div>
    </div>
  )
}
