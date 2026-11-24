import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { FileText, Save } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { FormField } from '@/components/shared/FormField'
import { toast } from '@/components/ui/use-toast'
import { salesApi } from '@/lib/api'
import type { Quotation } from '@/types'
import { apiMessage } from '@/lib/errors'

type Terms = { paymentTerms: string; deliveryTerms: string; freightTerms: string; otherTerms: string }

const FIELDS: { key: keyof Terms; label: string; rows: number }[] = [
  { key: 'paymentTerms', label: 'Payment', rows: 2 },
  { key: 'deliveryTerms', label: 'Delivery', rows: 2 },
  { key: 'freightTerms', label: 'Freight', rows: 2 },
  { key: 'otherTerms', label: 'Other terms (one per line)', rows: 4 },
]

const termsOf = (q: Quotation): Terms => ({
  paymentTerms: q.paymentTerms ?? '', deliveryTerms: q.deliveryTerms ?? '',
  freightTerms: q.freightTerms ?? '', otherTerms: q.otherTerms ?? '',
})

/**
 * Terms printed on the customer's quotation. A new quote starts from Quote settings; a draft can change them,
 * a sent quote keeps them (Revise to change).
 */
export function QuotationTermsCard({ quotation, editable }: { quotation: Quotation; editable: boolean }) {
  const qc = useQueryClient()
  const [terms, setTerms] = useState<Terms>(termsOf(quotation))
  useEffect(() => { setTerms(termsOf(quotation)) }, [quotation])
  const saved = termsOf(quotation)
  const dirty = FIELDS.some((f) => terms[f.key] !== saved[f.key])

  const mutation = useMutation({
    mutationFn: () => salesApi.updateQuotation(quotation.id, terms),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['quotation', quotation.id] })
      toast({ title: 'Terms saved' })
    },
    onError: (e: unknown) => toast({ title: 'Error', description: apiMessage(e), variant: 'destructive' }),
  })

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2"><FileText className="h-5 w-5" />Terms &amp; Conditions</CardTitle>
          <CardDescription>Printed on the customer's quotation{editable ? '' : ' — revise the quotation to change them'}.</CardDescription>
        </div>
        {editable && dirty && (
          <Button size="sm" onClick={() => mutation.mutate()} disabled={mutation.isPending}>
            <Save className="mr-1 h-3.5 w-3.5" />{mutation.isPending ? 'Saving…' : 'Save terms'}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {editable ? (
          <div className="grid gap-4 md:grid-cols-2">
            {FIELDS.map((f) => (
              <FormField key={f.key} label={f.label} className={f.key === 'otherTerms' ? 'md:col-span-2' : undefined}>
                <Textarea rows={f.rows} value={terms[f.key]} onChange={(e) => setTerms({ ...terms, [f.key]: e.target.value })} />
              </FormField>
            ))}
          </div>
        ) : (
          <dl className="grid gap-3 text-sm md:grid-cols-2">
            {FIELDS.map((f) => (
              <div key={f.key} className={f.key === 'otherTerms' ? 'md:col-span-2' : undefined}>
                <dt className="text-muted-foreground">{f.label}</dt>
                <dd className="whitespace-pre-line">{saved[f.key] || '—'}</dd>
              </div>
            ))}
          </dl>
        )}
      </CardContent>
    </Card>
  )
}
