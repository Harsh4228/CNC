/**
 * Permanent delete for a list: tick rows (one or many) → "Delete permanently" → for documents, a preview of what
 * goes with them → the user's password → done. Only for users with admin.permanentDelete (Admin). Records still in
 * use are kept and listed with the reason. Deactivate stays the everyday action; this is for test data and mistakes.
 *
 *   const del = usePermanentDelete('customers')                   // master data
 *   const del = usePermanentDelete('work-orders', { document: true })  // documents: preview of what goes with them
 *   <DataTable {...del.tableProps} toolbar={del.button} … />
 *   {del.dialog}
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { PasswordConfirmDialog } from '@/components/shared/PasswordConfirmDialog'
import { usePermissions } from '@/hooks/usePermissions'
import api, { confirmWith } from '@/lib/api/client'
import { apiMessage } from '@/lib/errors'

interface Preview { alsoDeleted: { table: string; label: string; count: number }[]; blocked: string | null }
interface Result { deleted: { id: string; name: string }[]; blocked: { id: string; name: string; reason: string }[] }

type Row = { id: string } & Record<string, unknown>
/** A row's number or name for the confirmation: WO-…, INV-…, a code, a name */
const NAME_FIELDS = ['woNo', 'soNo', 'quotNo', 'rfqNo', 'poNo', 'grnNo', 'dnNo', 'invNo', 'noteNo', 'returnNo', 'challanNo', 'ticketNo',
  'inspectionNo', 'ncrNo', 'capaNo', 'approvalNo', 'incidentNo', 'saleNo', 'lotNo', 'issueNo', 'receiptNo', 'requestNo', 'complaintNo',
  'drawingNo', 'code', 'name']
const rowName = (r: Row) => {
  for (const f of NAME_FIELDS) if (typeof r[f] === 'string' && r[f]) return f === 'code' && typeof r.name === 'string' ? `${r.code} ${r.name}` : String(r[f])
  return r.id
}

export function usePermanentDelete<T extends { id: string } = Row>(entity: string, opts: {
  /** How a row is named in the confirmation (default: its number, code or name) */
  name?: (row: T) => string
  /** Documents: show what goes with them before asking for the password */
  document?: boolean
} = {}) {
  const qc = useQueryClient()
  const allowed = usePermissions().can('admin.permanentDelete')
  const [selected, setSelected] = useState<T[]>([])
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [checking, setChecking] = useState(false)

  const start = async () => {
    setPreview(null)
    if (opts.document) {
      setChecking(true)
      try {
        const r = await api.post('/admin/permanent-delete/preview', { entity, ids: selected.map(s => s.id) })
        setPreview(r.data as Preview)
      } catch (e) {
        toast({ title: 'Could not check what would be deleted', description: apiMessage(e), variant: 'destructive' })
        return
      } finally { setChecking(false) }
    }
    setOpen(true)
  }

  const confirm = async (password: string) => {
    const r = await api.post('/admin/permanent-delete', { entity, ids: selected.map(s => s.id) }, confirmWith(password))
    const res = r.data as Result
    // Every list and detail on screen reads again (a document's lines, stock, the dashboard…)
    await qc.invalidateQueries()
    setSelected(cur => cur.filter(r => res.blocked.some(b => b.id === r.id)))
    toast({
      title: `${res.deleted.length} deleted permanently${res.blocked.length ? ` · ${res.blocked.length} kept (in use)` : ''}`,
      description: res.blocked.length ? res.blocked.slice(0, 5).map(b => `${b.name}: ${b.reason}`).join(' · ') + (res.blocked.length > 5 ? ` · and ${res.blocked.length - 5} more` : '') : undefined,
      variant: res.blocked.length && !res.deleted.length ? 'destructive' : undefined,
    })
  }

  const names = selected.slice(0, 8).map(r => (opts.name ? opts.name(r) : rowName(r as unknown as Row)))
  const description = (
    <>
      <span className="block">
        {selected.length === 1 ? 'This record is' : `These ${selected.length} records are`} removed for good — this cannot be undone:
      </span>
      <span className="mt-1 block font-medium text-foreground">{names.join(', ')}{selected.length > 8 ? ` and ${selected.length - 8} more` : ''}</span>
      {preview?.blocked && <span className="mt-2 block text-destructive">{preview.blocked}</span>}
      {!!preview?.alsoDeleted.length && (
        <span className="mt-2 block">
          Also deleted with {selected.length === 1 ? 'it' : 'them'}: {preview.alsoDeleted.map(a => `${a.count || ''} ${a.label}`.trim()).join(', ')}.
          {' '}Stock that was issued is not given back.
        </span>
      )}
      <span className="mt-2 block">Records that are still used elsewhere are kept and listed after. To hide a record but keep it, deactivate it instead.</span>
    </>
  )

  return {
    allowed,
    /** Spread on DataTable: tick boxes when the user may delete */
    tableProps: allowed
      // Typed loosely on purpose: the table keeps inferring its row type from its own data
      ? { enableRowSelection: true, onSelectionChange: (rows: unknown[]) => setSelected(rows as T[]), getRowId: (row: unknown) => (row as { id: string }).id }
      : {},
    /** Screens without the shared table (cards, own rows): tick boxes by hand */
    selection: {
      isSelected: (id: string) => selected.some(r => r.id === id),
      toggle: (row: T) => setSelected(cur => (cur.some(r => r.id === row.id) ? cur.filter(r => r.id !== row.id) : [...cur, row])),
      clear: () => setSelected([]),
      count: selected.length,
    },
    /** The toolbar button (nothing when the user may not delete) */
    // Always shown to who may delete, so it is clear records can be deleted: greyed until rows are ticked
    button: allowed ? (
      <Button type="button" variant={selected.length ? 'destructive' : 'outline'} size="sm" disabled={checking || !selected.length}
        title={selected.length ? undefined : 'Tick the rows to delete in the list first'}
        className={selected.length ? undefined : 'text-destructive/70'} onClick={() => { void start() }}>
        <Trash2 className="mr-1.5 h-4 w-4" />{checking ? 'Checking…' : selected.length ? `Delete permanently (${selected.length})` : 'Delete — tick rows first'}
      </Button>
    ) : null,
    dialog: allowed ? (
      <PasswordConfirmDialog open={open} onOpenChange={setOpen} title={`Delete ${selected.length} permanently?`}
        description={description} confirmLabel="Delete permanently" onConfirm={confirm} />
    ) : null,
  }
}
