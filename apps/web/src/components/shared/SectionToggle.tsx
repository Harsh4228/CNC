import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * Show / Hide button for a card section that starts folded (e.g. Terms & Conditions). Sits on the right of the card
 * header; `controls` names the section it opens and closes, for screen readers.
 */
export function SectionToggle({ open, onToggle, controls }: { open: boolean; onToggle: () => void; controls: string }) {
  return (
    <Button type="button" size="sm" variant="outline" onClick={onToggle} aria-expanded={open} aria-controls={controls}>
      <ChevronDown className={`mr-1 h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      {open ? 'Hide' : 'Show'}
    </Button>
  )
}
