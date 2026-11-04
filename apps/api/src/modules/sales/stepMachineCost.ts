// Machine cost per piece of one routing step. Setup has its own rate when one is set for the machine type (blank = the
// run rate); it is spread over the lot. Cycle + load / unload run at the run rate.
const round = (n: number, dp = 4) => Math.round((n + Number.EPSILON) * 10 ** dp) / 10 ** dp

export const stepMachineCost = ({ setupMin, cycleMin, loadUnloadMin, rate, setupRate, lotSize }: {
  setupMin: number
  cycleMin: number
  loadUnloadMin: number
  rate: number | null
  setupRate?: number | null
  lotSize: number
}) => ({
  setupCost: round((setupMin * ((setupRate ?? rate ?? 0) / 60)) / Math.max(lotSize, 1)),
  cycleCost: round((cycleMin + loadUnloadMin) * ((rate ?? 0) / 60)),
})
