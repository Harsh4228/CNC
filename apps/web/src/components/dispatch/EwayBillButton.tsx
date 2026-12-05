// "E-way bill JSON" for a challan (the customer's material going back, or goods to a job worker): downloads the file
// for the portal's bulk upload, or says what is missing (vehicle, HSN, the customer's address…).
import { useState } from 'react'
import { FileJson } from 'lucide-react'
import { toast } from '@/components/ui/use-toast'
import api from '@/lib/api'
import { apiMessage } from '@/lib/errors'

interface JsonAnswer { problems: string[]; fileName: string; json: unknown }

export function EwayBillButton({ url, className }: { url: string; className?: string }) {
  const [busy, setBusy] = useState(false)
  const go = async () => {
    setBusy(true)
    try {
      const r = (await api.get(url)).data as JsonAnswer
      if (r.problems.length || !r.json) {
        toast({ title: 'E-way bill cannot be made yet', description: r.problems.join(' · '), variant: 'destructive' })
        return
      }
      const blob = new Blob([JSON.stringify(r.json, null, 2)], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = r.fileName
      a.click()
      URL.revokeObjectURL(a.href)
      toast({ title: `${r.fileName} downloaded`, description: 'Upload it on the e-way bill portal (Generate bulk).' })
    } catch (e) {
      toast({ title: 'Could not make the e-way bill', description: apiMessage(e), variant: 'destructive' })
    } finally { setBusy(false) }
  }
  return (
    <button type="button" disabled={busy} onClick={() => { void go() }} className={className ?? 'inline-flex items-center gap-1 text-primary hover:underline disabled:opacity-50'}>
      <FileJson className="h-3.5 w-3.5" />{busy ? 'Making…' : 'E-way bill JSON'}
    </button>
  )
}
