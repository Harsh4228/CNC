// Fill the simulator's tool sizes (cutter, shank, holder) from a tool of the CAM tool library and its holder.
import { useQuery } from '@tanstack/react-query'
import { ToolPicker } from '@/pages/cam/ToolPicker'
import { camToolApi } from '@/lib/api'
import { sizesFromLibrary } from '@/lib/toolShape'
import type { ToolSettings } from './NcStockPanel'

const KINDS = ['END_MILL', 'DRILL', 'TAP', 'REAMER', 'CHAMFER_MILL', 'FACE_MILL'] as const

export default function NcToolLibraryFill({ tool, onTool }: { tool: ToolSettings; onTool: (t: ToolSettings) => void }) {
  const holders = useQuery({ queryKey: ['cam-holders'], queryFn: () => camToolApi.holders(), staleTime: 60_000 })
  return (
    <div className="space-y-1">
      <ToolPicker kinds={[...KINDS]} onPick={t => {
        if (!t) return
        const holder = holders.data?.find(h => h.id === t.holderId)
        onTool({ ...tool, ...sizesFromLibrary(t, holder, tool) })
      }} />
      <p className="text-[11px] text-muted-foreground">Takes the diameter, stick-out and holder from the library. The flute length is not in the library, so it is taken as 2.5 diameters: set it below.</p>
    </div>
  )
}
