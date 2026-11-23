// E-invoice / e-way bill for one invoice or credit note. Step 1: download the government JSON (or see what is missing
// in the masters). Step 2: upload it on the portal. Step 3: paste the portal's answer here — the IRN, acknowledgement
// and signed QR are saved and the print shows the QR. A live IRN can be marked cancelled after cancelling it on the
// portal (allowed there within 24 hours).
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Download, ExternalLink } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { dispatchApi } from '@/lib/api'
import { serverMessage } from '@/lib/gstNotes'

export interface EinvoiceTarget {
  kind: 'invoices' | 'credit-notes'
  id: string
  number: string
  irn: string | null
  irnCancelled?: boolean
}

interface JsonAnswer { problems: string[]; fileName: string; json: unknown }

const downloadJson = (fileName: string, json: unknown) => {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' }))
  a.download = fileName
  a.click()
  URL.revokeObjectURL(a.href)
}

export function EinvoiceDialog({ target, onClose }: { target: EinvoiceTarget | null; onClose: () => void }) {
  const qc = useQueryClient()
  const [problems, setProblems] = useState<string[] | null>(null)
  const [response, setResponse] = useState('')
  const [manualIrn, setManualIrn] = useState('')
  const [busy, setBusy] = useState<'einvoice' | 'eway' | null>(null)
  const live = !!target?.irn && !target.irnCancelled

  const close = () => { setProblems(null); setResponse(''); setManualIrn(''); onClose() }
  const refresh = () => {
    qc.invalidateQueries({ queryKey: [target?.kind === 'invoices' ? 'invoices' : 'credit-notes'] })
    qc.invalidateQueries({ queryKey: ['invoice-print'] })
    qc.invalidateQueries({ queryKey: ['credit-note'] })
  }

  const fetchJson = async (which: 'einvoice' | 'eway') => {
    if (!target) return
    setBusy(which)
    try {
      const r = (which === 'einvoice' ? await dispatchApi.getEinvoiceJson(target.kind, target.id) : await dispatchApi.getEwayBillJson(target.id)) as JsonAnswer
      setProblems(r.problems)
      if (!r.problems.length && r.json) {
        downloadJson(r.fileName, r.json)
        toast({ title: `${r.fileName} downloaded`, description: which === 'einvoice' ? 'Upload it on the e-invoice portal, then paste the answer below.' : 'Upload it on the e-way bill portal (Generate bulk).' })
      }
    } catch (e) {
      toast({ title: 'Could not make the file', description: serverMessage(e), variant: 'destructive' })
    } finally { setBusy(null) }
  }

  const save = useMutation({
    mutationFn: () => dispatchApi.saveIrn(target?.kind ?? 'invoices', target?.id ?? '', response.trim() ? { response: response.trim() } : { irn: manualIrn.trim() }),
    onSuccess: (r: { irn: string; ackNo: string | null; ewbNo?: string | null }) => {
      refresh()
      toast({ title: 'IRN saved', description: [r.ackNo && `Ack. ${r.ackNo}`, r.ewbNo && `E-way bill ${r.ewbNo}`].filter(Boolean).join(' · ') || undefined })
      close()
    },
    onError: (e) => toast({ title: 'Not saved', description: serverMessage(e), variant: 'destructive' }),
  })
  const cancelIrn = useMutation({
    mutationFn: () => dispatchApi.markIrnCancelled(target?.id ?? ''),
    onSuccess: () => { refresh(); toast({ title: 'IRN marked as cancelled' }); close() },
    onError: (e) => toast({ title: 'Not changed', description: serverMessage(e), variant: 'destructive' }),
  })

  return (
    <Modal open={!!target} onOpenChange={(o) => { if (!o) close() }} size="lg" title={`E-invoice — ${target?.number ?? ''}`}
      description="Download the file, upload it on the government portal, then paste the portal's answer here."
      footer={<Button variant="outline" onClick={close}>Close</Button>}>
      <div className="space-y-5 text-sm">
        {live && (
          <div className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-emerald-900">
            <p className="font-medium">IRN saved</p>
            <p className="break-all font-mono text-xs">{target?.irn}</p>
          </div>
        )}
        <section className="space-y-2">
          <p className="font-medium">1. Download</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => { void fetchJson('einvoice') }} disabled={!!busy}>
              <Download className="mr-2 h-4 w-4" />{busy === 'einvoice' ? 'Checking…' : 'E-invoice JSON'}
            </Button>
            {target?.kind === 'invoices' && (
              <Button variant="outline" onClick={() => { void fetchJson('eway') }} disabled={!!busy}>
                <Download className="mr-2 h-4 w-4" />{busy === 'eway' ? 'Checking…' : 'E-way bill JSON'}
              </Button>
            )}
          </div>
          {problems && problems.length > 0 && (
            <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
              <p className="font-medium">Fix these first:</p>
              <ul className="ml-5 list-disc">{problems.map(p => <li key={p}>{p}</li>)}</ul>
            </div>
          )}
        </section>
        <section className="space-y-1">
          <p className="font-medium">2. Upload on the portal</p>
          <p className="text-muted-foreground">
            E-invoice: <a className="inline-flex items-center gap-1 underline" href="https://einvoice1.gst.gov.in" target="_blank" rel="noreferrer noopener">einvoice1.gst.gov.in<ExternalLink className="h-3 w-3" /></a> → Bulk upload.
            E-way bill only: <a className="inline-flex items-center gap-1 underline" href="https://ewaybillgst.gov.in" target="_blank" rel="noreferrer noopener">ewaybillgst.gov.in<ExternalLink className="h-3 w-3" /></a> → Generate bulk.
          </p>
        </section>
        <section className="space-y-2">
          <p className="font-medium">3. Paste the portal's answer</p>
          <FormField label="Answer from the portal (JSON)" hint="Paste the whole answer: the IRN, acknowledgement, signed QR and e-way bill number are read from it">
            <Textarea rows={4} value={response} onChange={(e) => setResponse(e.target.value)} className="font-mono text-xs" placeholder='{"AckNo": …, "Irn": "…", "SignedQRCode": "…"}' />
          </FormField>
          {!response.trim() && (
            <FormField label="Or only the IRN" hint="64 letters and digits (the QR then is not printed)">
              <Input value={manualIrn} maxLength={64} onChange={(e) => setManualIrn(e.target.value)} className="font-mono text-xs" />
            </FormField>
          )}
          <Button onClick={() => save.mutate()} disabled={save.isPending || (!response.trim() && manualIrn.trim().length !== 64)}>
            {save.isPending ? 'Saving…' : 'Save IRN'}
          </Button>
        </section>
        {live && target?.kind === 'invoices' && (
          <section className="space-y-2 border-t pt-4">
            <p className="text-muted-foreground">Cancelled this IRN on the portal? Mark it here so the invoice can be cancelled.</p>
            <Button variant="ghost" className="text-destructive" onClick={() => cancelIrn.mutate()} disabled={cancelIrn.isPending}>
              {cancelIrn.isPending ? 'Saving…' : 'IRN was cancelled on the portal'}
            </Button>
          </section>
        )}
      </div>
    </Modal>
  )
}
