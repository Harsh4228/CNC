import { Sparkles } from 'lucide-react'

/** Inline "Claude is working" banner for AI steps that take a minute or more. */
export function AiProgress({ label, elapsedSec, hint }: { label: string; elapsedSec: number; hint?: string }) {
  const mm = Math.floor(elapsedSec / 60)
  const ss = String(elapsedSec % 60).padStart(2, '0')
  return (
    <div className="flex items-center gap-3 rounded-md border border-purple-200 bg-purple-50 px-3 py-2 text-sm text-purple-800">
      <Sparkles className="h-4 w-4 shrink-0 animate-pulse" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{label}</p>
        <p className="text-xs text-purple-700/80">{hint ?? 'This usually takes 1–3 minutes. You can keep working on other tabs.'}</p>
      </div>
      <span className="font-mono text-xs tabular-nums">{mm}:{ss}</span>
    </div>
  )
}
