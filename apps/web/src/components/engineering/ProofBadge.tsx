import { Badge } from '@/components/ui/badge'
import type { ProofCode, ProofState } from '@/lib/api'

const VARIANT: Record<ProofCode, 'outline' | 'info' | 'success' | 'error'> = { NOT_YET: 'outline', DRY_RUN_DONE: 'info', FIRST_PART: 'success', FAILED: 'error' }

/** "Proven: not yet / dry run done / first part passed" — information only, releasing does not depend on it. */
export function ProofBadge({ proof, className }: { proof: Pick<ProofState, 'code' | 'label' | 'detail'> | null | undefined; className?: string }) {
  if (!proof) return null
  return <Badge variant={VARIANT[proof.code]} title={proof.detail} className={className}>Proven: {proof.label.toLowerCase()}</Badge>
}
