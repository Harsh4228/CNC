/** Which edges of a sideways-scrolling bar still hide something (so a fade can hint "more this way") */
export function fadeEdges(scrollLeft: number, clientWidth: number, scrollWidth: number): { left: boolean; right: boolean } {
  const room = scrollWidth - clientWidth
  if (room <= 1) return { left: false, right: false }
  return { left: scrollLeft > 1, right: scrollLeft < room - 1 }
}
