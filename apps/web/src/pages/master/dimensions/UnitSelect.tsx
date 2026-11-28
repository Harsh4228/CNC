// The unit of one dimension, chosen by hand (Dimensions tab, Edit): a size read in the wrong unit is corrected
// here. Only the unit changes — "Convert units" changes the values too.
const UNITS = ['mm', 'inch', 'deg', 'µm']

export function UnitSelect({ value, onChange, changed }: { value: string | null | undefined; onChange: (v: string) => void; changed?: boolean }) {
  const v = value || 'mm'
  return (
    <select value={v} onChange={e => onChange(e.target.value)} title="Unit of this size — only the label changes; use Convert units to change the values"
      className={`absolute right-0 top-full h-4 cursor-pointer appearance-none rounded border-0 bg-transparent px-1 text-right text-2xs leading-4 hover:bg-accent focus:outline-none focus:ring-1 focus:ring-ring ${changed ? 'italic text-sky-700' : 'text-muted-foreground'}`}>
      {(UNITS.includes(v) ? UNITS : [...UNITS, v]).map(u => <option key={u} value={u}>{u}</option>)}
    </select>
  )
}
