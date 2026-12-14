/** Drawings of what CAM will do: the half section with the tool path, and the hole positions of one side. */
import type { CamHole, CamSetup } from '@/lib/api'

const line = (points: [number, number][]) => points.map(([z, r]) => `${z},${-r}`).join(' ')

export function ToolPathView({ setup, length }: { setup: CamSetup; length: number }) {
  const left = -(length + setup.faceStock), right = setup.faceStock
  const pad = Math.max(length, setup.stockR) * 0.08 + 3
  const thin = { vectorEffect: 'non-scaling-stroke' as const, fill: 'none' }
  return (
    <div>
      <svg viewBox={`${left - pad} ${-setup.stockR - pad} ${right - left + 2 * pad} ${setup.stockR + 2 * pad}`} className="max-h-[60vh] w-full rounded-md border bg-slate-50" role="img" aria-label={`Tool path for end ${setup.end}`}>
        <line x1={left - pad} y1={0} x2={right + pad} y2={0} stroke="#94a3b8" strokeDasharray="8 4" {...thin} />
        <rect x={left} y={-setup.stockR} width={right - left} height={setup.stockR - setup.preHoleR} stroke="#b45309" strokeDasharray="6 4" {...thin} />
        <polygon points={line(setup.model)} fill="#cbd5e1" stroke="#475569" vectorEffect="non-scaling-stroke" />
        {setup.rough.map(([z1, r1, z2, r2], i) => <line key={i} x1={z1} y1={-r1} x2={z2} y2={-r2} stroke="#2563eb" opacity={0.6} {...thin} />)}
        {setup.finishOd.length > 0 && <polyline points={line(setup.finishOd)} stroke="#16a34a" strokeWidth={2.5} {...thin} />}
        {setup.finishBore.length > 0 && <polyline points={line(setup.finishBore)} stroke="#ea580c" strokeWidth={2.5} {...thin} />}
        {setup.grooves.map(([z1, z2, floor, top], i) => <rect key={i} x={z2} y={-Math.max(floor, top)} width={z1 - z2} height={Math.abs(top - floor)} fill="#dc2626" opacity={0.5} />)}
        {setup.threads.map(([z1, z2, minor, major], i) => <rect key={i} x={z2} y={-major} width={z1 - z2} height={major - minor} fill="#7c3aed" opacity={0.6} />)}
        <line x1={0} y1={-setup.stockR - pad / 2} x2={0} y2={0} stroke="#dc2626" {...thin} />
        <text x={0} y={-setup.stockR - pad / 2} fontSize={pad / 4} textAnchor="middle" fill="#dc2626">Z0</text>
        <text x={left - pad / 2} y={-setup.stockR - pad / 2} fontSize={pad / 4} fill="#475569">chuck side</text>
      </svg>
      <p className="mt-1 flex flex-wrap gap-3 text-xs text-muted-foreground">
        <span><i className="mr-1 inline-block h-2 w-4 bg-slate-300" />finished part</span>
        <span><i className="mr-1 inline-block h-2 w-4 border border-dashed border-amber-700" />stock</span>
        <span><i className="mr-1 inline-block h-0.5 w-4 bg-blue-600" />roughing</span>
        <span><i className="mr-1 inline-block h-0.5 w-4 bg-green-600" />finish outside</span>
        <span><i className="mr-1 inline-block h-0.5 w-4 bg-orange-600" />finish bore</span>
        {setup.grooves.length > 0 && <span><i className="mr-1 inline-block h-2 w-4 bg-red-600/50" />groove</span>}
        {setup.threads.length > 0 && <span><i className="mr-1 inline-block h-2 w-4 bg-violet-600/60" />thread</span>}
      </p>
    </div>
  )
}

export function HoleMap({ holes, outerDia }: { holes: CamHole[]; outerDia: number }) {
  const reach = Math.max(outerDia / 2, ...holes.map(h => Math.hypot(h.x, h.y) + h.dia), 10) * 1.15
  const font = reach / 16
  return (
    <svg viewBox={`${-reach} ${-reach} ${2 * reach} ${2 * reach}`} className="max-h-80 w-full rounded-md border bg-slate-50" role="img" aria-label="Hole positions">
      {outerDia > 0 && <circle r={outerDia / 2} fill="#e2e8f0" stroke="#475569" vectorEffect="non-scaling-stroke" />}
      <line x1={-reach} y1={0} x2={reach} y2={0} stroke="#94a3b8" strokeDasharray="8 4" vectorEffect="non-scaling-stroke" />
      <line x1={0} y1={-reach} x2={0} y2={reach} stroke="#94a3b8" strokeDasharray="8 4" vectorEffect="non-scaling-stroke" />
      <text x={reach - font} y={-font / 2} fontSize={font} textAnchor="end" fill="#475569">X+</text>
      <text x={font / 2} y={-reach + font} fontSize={font} fill="#475569">Y+</text>
      {holes.map((h, i) => {
        // Seen from end A: a side B hole's Y is mirrored
        const y = h.side === 'B' ? h.y : -h.y
        return (
          <g key={i}>
            <circle cx={h.x} cy={y} r={h.dia / 2} fill={h.note ? '#fca5a5' : h.side === 'B' ? '#64748b' : '#334155'} />
            <text x={h.x} y={y - h.dia / 2 - font / 3} fontSize={font} textAnchor="middle">{i + 1}</text>
          </g>
        )
      })}
      <text x={-reach + font / 2} y={reach - font / 2} fontSize={font} fill="#475569">seen from end A</text>
    </svg>
  )
}

/** The pockets of one side from above, with the path of the cutter's centre */
export function PocketMap({ outlines, paths }: { outlines: [number, number][][]; paths: [number, number][][] }) {
  if (!outlines.length) return null
  const all = outlines.flat()
  const xs = all.map(p => p[0]), ys = all.map(p => -p[1])
  const pad = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 0.05 + 2
  const points = (ring: [number, number][]) => ring.map(([x, y]) => `${x},${-y}`).join(' ')
  return (
    <svg viewBox={`${Math.min(...xs) - pad} ${Math.min(...ys) - pad} ${Math.max(...xs) - Math.min(...xs) + 2 * pad} ${Math.max(...ys) - Math.min(...ys) + 2 * pad}`} className="max-h-80 w-full rounded-md border bg-slate-50" role="img" aria-label="Pocket tool path">
      {outlines.map((ring, i) => <polygon key={i} points={points(ring)} fill="none" stroke="#475569" strokeWidth={2} vectorEffect="non-scaling-stroke" />)}
      {paths.map((path, i) => <polyline key={i} points={points(path)} fill="none" stroke="#2563eb" opacity={0.7} vectorEffect="non-scaling-stroke" />)}
    </svg>
  )
}
