// The company's machine types (Master → Machines → Machine types): the code is stored, the name is shown.
import { useQuery } from '@tanstack/react-query'
import { masterApi } from '@/lib/api'
import { enumLabel } from '@/lib/machineCost'

export type MachineTypeOption = { code: string; name: string }

export function useMachineTypes() {
  const { data = [], isLoading } = useQuery({
    queryKey: ['machine-types'],
    queryFn: masterApi.getMachineTypes,
    staleTime: 5 * 60_000,
  })
  /** VMC → "VMC", TURN_MILL → the company's name for it (or "Turn Mill") */
  const label = (code: string | null | undefined) =>
    (code && data.find(t => t.code === code)?.name) || enumLabel(code)
  return { types: data as MachineTypeOption[], codes: data.map(t => t.code), label, isLoading }
}
