// Machine cost per piece of one routing step: the time per piece (cycle + load + unload + measuring) at the run rate.
// Setup is NOT in the piece cost (the shop decided so); setupCost stays 0 and setupInfo gives what the setup time
// costs at its rate (its own setup rate when set, else the run rate) — shown for information only.
const round = (n: number, dp = 4) => Math.round((n + Number.EPSILON) * 10 ** dp) / 10 ** dp

export const stepMachineCost = ({ setupMin, cycleMin, loadUnloadMin, unloadMin = 0, measureMin = 0, rate, setupRate }: {
  setupMin: number
  cycleMin: number
  /** Loading one piece */
  loadUnloadMin: number
  unloadMin?: number
  measureMin?: number
  rate: number | null
  setupRate?: number | null
  lotSize?: number
}) => ({
  setupCost: 0,
  /** The setup time's cost, once per setup — information, not in the piece cost */
  setupInfo: round(setupMin * ((setupRate ?? rate ?? 0) / 60), 2),
  cycleCost: round((cycleMin + loadUnloadMin + unloadMin + measureMin) * ((rate ?? 0) / 60)),
})
