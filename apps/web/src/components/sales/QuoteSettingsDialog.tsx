import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { salesApi } from '@/lib/api'
import { RejectionInput } from './RejectionInput'
import type { CostingSettings, QuoteTerms } from '@/types'
import { apiMessage } from '@/lib/errors'

type NumField = keyof CostingSettings

const NUMBER_FIELDS: { key: NumField; label: string; hint: string; suffix: string }[] = [
  { key: 'defaultOverheadPercent', label: 'Overhead', hint: 'Only when no Shop costs are entered (Finance → Shop costs)', suffix: '%' },
  { key: 'defaultMarginPercent', label: 'Margin', hint: 'Profit on top of cost', suffix: '%' },
  { key: 'defaultScrapPercent', label: 'Rejection allowance', hint: 'Bad pieces the good ones pay for — used until an item has production history', suffix: 'pcs' },
  { key: 'packingPercent', label: 'Packing & forwarding', hint: '% of the ex-works price, on every new line', suffix: '%' },
  { key: 'freightPerKg', label: 'Freight per kg', hint: '0 = ex-works, freight extra', suffix: '₹/kg' },
  { key: 'labourRatePerHour', label: 'Labour rate', hint: 'Hand work: inspection, deburring, assembly', suffix: '₹/hr' },
  { key: 'defaultUtilizationPercent', label: 'Machine utilization', hint: 'For machines without their own %', suffix: '%' },
  { key: 'quoteValidityDays', label: 'Quote validity', hint: 'Days a new quotation is valid', suffix: 'days' },
]

const TERM_FIELDS: { key: keyof QuoteTerms; label: string; rows: number }[] = [
  { key: 'paymentTerms', label: 'Payment terms', rows: 2 },
  { key: 'deliveryTerms', label: 'Delivery', rows: 2 },
  { key: 'freightTerms', label: 'Freight', rows: 2 },
  { key: 'otherTerms', label: 'Other terms (one per line)', rows: 4 },
]

/**
 * Sales → Quotations → Quote settings: the shop defaults every new quotation line is priced with, and the
 * default terms printed on new quotations. Existing lines keep their own values (Recalculate re-reads costs).
 */
export function QuoteSettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const qc = useQueryClient()
  const { data: settings } = useQuery<CostingSettings>({ queryKey: ['costing-settings'], queryFn: salesApi.getCostingSettings, enabled: open })
  const { data: terms } = useQuery<QuoteTerms>({ queryKey: ['quote-terms'], queryFn: salesApi.getQuoteTerms, enabled: open })
  const [nums, setNums] = useState<Record<string, string>>({})
  const [text, setText] = useState<QuoteTerms | null>(null)

  useEffect(() => {
    if (open && settings) setNums(Object.fromEntries(NUMBER_FIELDS.map((f) => [f.key, String(settings[f.key] ?? '')])))
  }, [open, settings])
  useEffect(() => { if (open && terms) setText(terms) }, [open, terms])

  const mutation = useMutation({
    mutationFn: async () => {
      await salesApi.updateCostingSettings(Object.fromEntries(NUMBER_FIELDS.map((f) => [f.key, nums[f.key]])))
      if (text) await salesApi.updateQuoteTerms(text)
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['costing-settings'] })
      void qc.invalidateQueries({ queryKey: ['quote-terms'] })
      void qc.invalidateQueries({ queryKey: ['item-cost'] })
      toast({ title: 'Quote settings saved', description: 'New quotation lines use them; existing lines keep their values.' })
      onOpenChange(false)
    },
    onError: (e: unknown) => toast({ title: 'Could not save', description: apiMessage(e), variant: 'destructive' }),
  })

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Quote settings"
      description="Defaults for pricing new quotation lines and the terms printed on new quotations."
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={() => mutation.mutate()} disabled={mutation.isPending || !settings}>{mutation.isPending ? 'Saving…' : 'Save'}</Button>
        </>
      }
    >
      <div className="max-h-[65vh] space-y-6 overflow-y-auto pr-1 md:max-h-none md:overflow-visible">
        <section>
          <h4 className="mb-3 text-sm font-semibold">Pricing</h4>
          <div className="grid gap-3 sm:grid-cols-2">
            {NUMBER_FIELDS.map((f) => (
              f.key === 'defaultScrapPercent' ? (
                <FormField key={f.key} label={f.label} hint={f.hint} className="sm:col-span-2">
                  <RejectionInput value={nums[f.key] ?? ''} onChange={(pct) => setNums({ ...nums, [f.key]: pct === '' ? '0' : pct })} />
                </FormField>
              ) : (
                <FormField key={f.key} label={`${f.label} (${f.suffix})`} hint={f.hint}>
                  <Input type="number" min="0" step="0.1" value={nums[f.key] ?? ''} onChange={(e) => setNums({ ...nums, [f.key]: e.target.value })} />
                </FormField>
              )
            ))}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Price per piece = (material + machining + tooling + outsourcing + other) ÷ (1 − rejection) × (1 + overhead) × (1 + margin),
            then + packing &amp; forwarding %, + freight, + one-time costs ÷ qty. GST is added on the quotation total.
          </p>
        </section>
        <section>
          <h4 className="mb-3 text-sm font-semibold">Default terms on new quotations</h4>
          <div className="grid gap-3">
            {text && TERM_FIELDS.map((f) => (
              <FormField key={f.key} label={f.label}>
                <Textarea rows={f.rows} value={text[f.key]} onChange={(e) => setText({ ...text, [f.key]: e.target.value })} />
              </FormField>
            ))}
          </div>
        </section>
      </div>
    </Modal>
  )
}
