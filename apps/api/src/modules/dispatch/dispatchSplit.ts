/** What stays in a finished goods row after a dispatch. */
export const dispatchSplit = (have: number, qty: number) => {
  const left = Math.round((have - qty) * 1000) / 1000
  return left > 0 ? left : 0
}
