// HR → Attendance → Import from machine: pick the attendance (biometric) machine's export, see what it will do
// (new days, replaced days, days marked by hand that are kept, unknown numbers), then save. Rules on the server
// (modules/hr/punchImport.ts).
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { toast } from '@/components/ui/use-toast'
import { hrApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import { serverMessage } from '@/lib/gstNotes'

interface PreviewRow {
  code: string; employee: { name: string; code: string } | null; workDate: string; inTime: string | null; outTime: string | null
  hours: number | null; punches: number; status: 'PRESENT' | 'HALF_DAY'; action: 'NEW' | 'REPLACE' | 'KEEP_MANUAL' | 'SAME' | 'UNKNOWN'
}
interface Preview {
  summary: { rowsRead: number; unreadable: number; days: number; new: number; replace: number; keepManual: number; same: number; unknownCodes: string[]; from: string | null; to: string | null }
  bad: { row: number; reason: string }[]
  preview: PreviewRow[]
}
const ACTION: Record<PreviewRow['action'], string> = {
  NEW: 'Will be added', REPLACE: 'Will replace', KEEP_MANUAL: 'Kept (marked by hand)', SAME: 'Already the same', UNKNOWN: 'Unknown number',
}

export function AttendanceImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const [file, setFile] = useState<File | null>(null)
  const [overwrite, setOverwrite] = useState(false)
  const [preview, setPreview] = useState<Preview | null>(null)
  const close = () => { setFile(null); setPreview(null); setOverwrite(false); onClose() }

  const check = useMutation({
    mutationFn: (f: { file: File; overwrite: boolean }) => hrApi.importAttendance(f.file, { commit: false, overwrite: f.overwrite }),
    onSuccess: (r: Preview) => setPreview(r),
    onError: (e) => { setPreview(null); toast({ title: 'Could not read the file', description: serverMessage(e), variant: 'destructive' }) },
  })
  const save = useMutation({
    mutationFn: () => hrApi.importAttendance(file as File, { commit: true, overwrite }),
    onSuccess: (r: { written: number }) => {
      qc.invalidateQueries({ queryKey: ['attendance-day'] })
      qc.invalidateQueries({ queryKey: ['attendance-month'] })
      toast({ title: `${r.written} days saved from the machine` })
      close()
    },
    onError: (e) => toast({ title: 'Not saved', description: serverMessage(e), variant: 'destructive' }),
  })
  const pick = (f: File | null, ow = overwrite) => { setFile(f); setPreview(null); if (f) check.mutate({ file: f, overwrite: ow }) }
  const s = preview?.summary
  const toSave = s ? s.new + s.replace : 0

  return (
    <Modal open={open} onOpenChange={(o) => { if (!o) close() }} size="lg" title="Import from the attendance machine"
      description="The machine's export as Excel (.xlsx) or .csv: a punch log (number, date, time) or a daily sheet (number, date, in, out)."
      footer={<>
        <Button variant="outline" onClick={close}>Cancel</Button>
        <Button onClick={() => save.mutate()} disabled={!preview || !toSave || save.isPending}>{save.isPending ? 'Saving…' : `Save ${toSave} days`}</Button>
      </>}>
      <div className="space-y-4 text-sm">
        <Input type="file" accept=".xlsx,.csv" onChange={(e) => pick(e.target.files?.[0] ?? null)} aria-label="Machine export file" />
        <label className="flex items-center gap-2">
          <Checkbox checked={overwrite} onCheckedChange={(v) => { const ow = v === true; setOverwrite(ow); if (file) pick(file, ow) }} />
          Also replace days already marked by hand
        </label>
        {check.isPending && <p className="text-muted-foreground">Reading the file…</p>}
        {s && (
          <div className="space-y-2">
            <p>
              <b>{s.days}</b> person-days{s.from ? ` from ${formatDate(s.from)} to ${formatDate(s.to)}` : ''}: <b>{s.new}</b> new, <b>{s.replace}</b> replaced,
              {' '}{s.keepManual} kept as marked by hand, {s.same} already the same.
            </p>
            {s.unknownCodes.length > 0 && (
              <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
                Numbers not found: {s.unknownCodes.slice(0, 20).join(', ')}{s.unknownCodes.length > 20 ? ` and ${s.unknownCodes.length - 20} more` : ''}.
                Set them as the Biometric ID on the employee (HR → Employees → edit), then import again.
              </p>
            )}
            {s.unreadable > 0 && (
              <p className="text-amber-800">{s.unreadable} rows could not be read{preview?.bad.length ? `, e.g. row ${preview.bad[0].row}: ${preview.bad[0].reason}` : ''}.</p>
            )}
            <div className="max-h-72 overflow-auto rounded-md border">
              <table className="w-full min-w-[560px] text-xs">
                <thead className="sticky top-0 bg-background"><tr className="border-b text-left text-muted-foreground"><th className="p-2">Person</th><th className="p-2">Day</th><th className="p-2">In</th><th className="p-2">Out</th><th className="p-2">Hours</th><th className="p-2">What happens</th></tr></thead>
                <tbody className="divide-y">
                  {preview?.preview.slice(0, 300).map((r, i) => (
                    <tr key={`${r.code}-${r.workDate}-${i}`} className={r.action === 'UNKNOWN' ? 'text-amber-800' : r.action === 'KEEP_MANUAL' || r.action === 'SAME' ? 'text-muted-foreground' : ''}>
                      <td className="p-2">{r.employee ? `${r.employee.name} (${r.employee.code})` : r.code}</td>
                      <td className="p-2">{formatDate(r.workDate)}</td>
                      <td className="p-2 tabular-nums">{r.inTime ?? '—'}</td>
                      <td className="p-2 tabular-nums">{r.outTime ?? '—'}</td>
                      <td className="p-2 tabular-nums">{r.hours ?? '—'}{r.status === 'HALF_DAY' ? ' (half day)' : ''}</td>
                      <td className="p-2">{ACTION[r.action]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {(preview?.preview.length ?? 0) > 300 && <p className="text-xs text-muted-foreground">Showing the first 300 of {preview?.preview.length}.</p>}
          </div>
        )}
      </div>
    </Modal>
  )
}
