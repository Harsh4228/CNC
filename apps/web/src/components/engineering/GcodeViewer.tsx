import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Download, Wrench } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import { errorMessage } from '@/lib/platformApi'
import { getFileUrl } from '@/lib/utils'

// ─── Types ────────────────────────────────────────────────────────────────────

interface PlaceholderBlock {
  featureId: string
  startLine: number
  endLine: number
}

interface GcodeViewerProps {
  programId: string
  versionId: string
  filePath: string | null
  programNo: string
  controller?: string | null
}

// ─── Syntax highlighting ──────────────────────────────────────────────────────

/**
 * Returns an array of React spans for one G-code line.
 * All content is set via text nodes — never innerHTML — so user data cannot inject HTML.
 */
function tokeniseLine(line: string): React.ReactNode {
  // Split on whitespace boundaries but keep delimiters for coordinates and words
  const tokens = line.split(/(?<=\s)|(?=\s)/)
  return tokens.map((token, i) => {
    const t = token.trim()
    if (!t) return token

    // Comment: ; ... or ( ... )
    if (t.startsWith(';') || t.startsWith('(')) {
      return <span key={i} className="text-gray-500 italic">{token}</span>
    }
    // G-words
    if (/^G\d/i.test(t)) {
      return <span key={i} className="text-blue-400">{token}</span>
    }
    // M-words
    if (/^M\d/i.test(t)) {
      return <span key={i} className="text-green-400">{token}</span>
    }
    // Tool / offset calls: T## or H##
    if (/^[TH]\d/i.test(t)) {
      return <span key={i} className="text-purple-400">{token}</span>
    }
    // Coordinates: X/Y/Z/A/B/C/I/J/K/F/S followed by a number
    if (/^[XYZABCIJKFS]-?\d/i.test(t)) {
      return <span key={i} className="text-gray-200">{token}</span>
    }
    return <span key={i}>{token}</span>
  })
}

// ─── Placeholder fill modal ───────────────────────────────────────────────────

function PlaceholderFillModal({
  open,
  featureId,
  programId,
  versionId,
  onClose,
}: {
  open: boolean
  featureId: string
  programId: string
  versionId: string
  onClose: () => void
}) {
  const qc = useQueryClient()
  const [code, setCode] = useState('')

  const fill = useMutation({
    mutationFn: () => engineeringApi.fillPlaceholder(programId, versionId, { featureId, code }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['nc-version-detail'] })
      qc.invalidateQueries({ queryKey: ['gcode-file', versionId] })
      toast({ title: 'Placeholder filled', description: 'The CAM code has replaced the placeholder block.' })
      setCode('')
      onClose()
    },
    onError: (e: unknown) => toast({ title: 'Failed to fill placeholder', description: errorMessage(e), variant: 'destructive' }),
  })

  return (
    <Modal
      open={open}
      onOpenChange={(o) => { if (!o) onClose() }}
      title="Fill Placeholder with CAM Code"
      description={`Feature ID: ${featureId}`}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={fill.isPending || !code.trim()} onClick={() => fill.mutate()}>
            <Wrench className="mr-1 h-3.5 w-3.5" />
            {fill.isPending ? 'Replacing…' : 'Replace Placeholder'}
          </Button>
        </>
      }
    >
      <FormField label="CAM G-code" hint="Paste the G-code block from your CAM software to replace this placeholder.">
        <Textarea
          value={code}
          onChange={e => setCode(e.target.value)}
          rows={14}
          spellCheck={false}
          placeholder={'G43 H01 Z50.\nG0 X0 Y0\nG1 Z-5. F200\n…\nG0 Z50.'}
          className="font-mono text-xs"
        />
      </FormField>
    </Modal>
  )
}

// ─── Main component ───────────────────────────────────────────────────────────

export function GcodeViewer({ programId, versionId, filePath, programNo, controller }: GcodeViewerProps) {
  const [fillFeatureId, setFillFeatureId] = useState<string | null>(null)
  const fileUrl = getFileUrl(filePath)

  // Fetch the NC file content
  const { data: fileContent, isLoading, error } = useQuery({
    queryKey: ['gcode-file', versionId, filePath],
    queryFn: async () => {
      if (!fileUrl) return ''
      const res = await fetch(fileUrl)
      if (!res.ok) throw new Error(`Failed to load file: ${res.statusText}`)
      return res.text()
    },
    enabled: !!fileUrl,
    staleTime: 60_000,
  })

  if (!filePath) {
    return (
      <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
        No NC file attached to this version.
      </div>
    )
  }

  if (isLoading) {
    return (
      <div className="rounded-md border bg-gray-950 p-4 text-center text-xs text-green-400">
        Loading G-code…
      </div>
    )
  }

  if (error || !fileContent) {
    return (
      <div className="rounded-md border border-destructive/30 bg-destructive/5 p-4 text-center text-sm text-destructive">
        Could not load NC file.{' '}
        {fileUrl && <a href={fileUrl} target="_blank" rel="noreferrer" className="underline">Download it directly.</a>}
      </div>
    )
  }

  const lines = fileContent.split(/\r?\n/)

  // Detect NEEDS_CAM_PLACEHOLDER blocks
  // Format: ; ===== NEEDS_CAM_PLACEHOLDER id=<featureId> =====
  const placeholders: PlaceholderBlock[] = []
  let currentPlaceholder: { featureId: string; startLine: number } | null = null

  lines.forEach((line, idx) => {
    const startMatch = line.match(/;\s*={3,}\s*NEEDS_CAM_PLACEHOLDER\s+id=(\S+)\s*={3,}/i)
    if (startMatch) {
      currentPlaceholder = { featureId: startMatch[1], startLine: idx }
    }
    if (currentPlaceholder && /;\s*={3,}\s*END_PLACEHOLDER\s*={3,}/i.test(line)) {
      placeholders.push({ ...currentPlaceholder, endLine: idx })
      currentPlaceholder = null
    }
  })

  // Build a set of placeholder line ranges for quick lookup
  const placeholderLineToFeatureId = new Map<number, string>()
  placeholders.forEach(ph => {
    for (let l = ph.startLine; l <= ph.endLine; l++) {
      placeholderLineToFeatureId.set(l, ph.featureId)
    }
  })

  function downloadFile() {
    if (!fileContent) return
    const ext = controller === 'SIEMENS' ? 'mpf' : controller === 'HEIDENHAIN' ? 'h' : 'nc'
    const blob = new Blob([fileContent.replace(/\r?\n/g, '\r\n')], { type: 'text/plain' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${programNo || 'program'}.${ext}`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <div className="space-y-2">
      {/* Toolbar */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span>{lines.length} lines</span>
          {placeholders.length > 0 && (
            <span className="rounded bg-orange-100 px-2 py-0.5 text-orange-800">
              {placeholders.length} placeholder{placeholders.length !== 1 ? 's' : ''} to fill
            </span>
          )}
        </div>
        <Button variant="outline" size="sm" onClick={downloadFile}>
          <Download className="mr-1 h-3.5 w-3.5" />Download NC File
        </Button>
      </div>

      {/* Code viewer */}
      <div className="rounded-md border border-gray-700 bg-gray-950 font-mono text-xs leading-relaxed overflow-auto max-h-[500px]">
        <table className="w-full border-collapse">
          <tbody>
            {lines.map((line, idx) => {
              const featureId = placeholderLineToFeatureId.get(idx)
              const isPlaceholderLine = featureId !== undefined
              const isPlaceholderStart = placeholders.some(ph => ph.startLine === idx)

              return (
                <tr
                  key={idx}
                  className={isPlaceholderLine ? 'bg-orange-950/60' : ''}
                >
                  {/* Line number */}
                  <td className="select-none w-10 pr-3 text-right text-gray-600 border-r border-gray-800 pl-2 py-0.5 align-top">
                    {idx + 1}
                  </td>
                  {/* Code */}
                  <td className="pl-3 py-0.5 text-green-300 whitespace-pre">
                    {isPlaceholderLine
                      ? <span className="text-orange-400">{line}</span>
                      : tokeniseLine(line)}
                  </td>
                  {/* Fill button on first line of placeholder */}
                  {isPlaceholderStart && featureId && (
                    <td className="pr-2 py-0.5 align-top">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-6 text-xs border-orange-400 text-orange-400 hover:bg-orange-950/40"
                        onClick={() => setFillFeatureId(featureId)}
                      >
                        <Wrench className="mr-1 h-3 w-3" />Fill with CAM
                      </Button>
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* Placeholder fill modal */}
      {fillFeatureId && (
        <PlaceholderFillModal
          open={!!fillFeatureId}
          featureId={fillFeatureId}
          programId={programId}
          versionId={versionId}
          onClose={() => setFillFeatureId(null)}
        />
      )}
    </div>
  )
}
