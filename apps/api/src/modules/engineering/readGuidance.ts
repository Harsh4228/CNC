// Re-reading a drawing "like a chat": the engineer's instructions and the balloons to read again go into the AI
// request, and the balloon numbers printed in the PDF itself (SOLIDWORKS Inspection and similar write them into
// the text layer) tell how many balloons the drawing really has — so a reading that stops early is caught.

/** "34-53, 7, 12" → ['7','12','34',…,'53'] (at most 300, in order, no repeats) */
export const parseBalloonList = (text: string | null | undefined): string[] => {
  const out = new Set<number>()
  for (const part of (text ?? '').split(/[,\s;]+/).filter(Boolean)) {
    const range = part.match(/^(\d{1,4})\s*[-–]\s*(\d{1,4})$/)
    if (range) {
      const [a, b] = [Number(range[1]), Number(range[2])].sort((x, y) => x - y)
      for (let n = a; n <= b && out.size < 300; n++) out.add(n)
    } else if (/^\d{1,4}$/.test(part)) out.add(Number(part))
  }
  return [...out].sort((a, b) => a - b).map(String)
}

/**
 * How many balloons the PDF's text layer shows: whole numbers that stand as their own item in a row (the text layer
 * joins items of one row with " | ") — balloon tools write each balloon number that way. A row of six or more such
 * numbers is the sheet's zone border (8 7 6 … 1), not balloons. The answer is the largest N with at least 90% of
 * 1…N present; null when the file shows none.
 */
export const balloonsInTextLayer = (text: string | null | undefined): number | null => {
  if (!text) return null
  const seen = new Set<number>()
  for (const line of text.split(/\r?\n/)) {
    const nums = line.split(/\s*\|\s*/).map(s => s.trim())
      .filter(item => /^\d{1,3}(\s+\d{1,3}){0,3}$/.test(item))
      .flatMap(item => item.split(/\s+/).map(Number))
    if (nums.length >= 6) continue
    for (const n of nums) if (n >= 1 && n <= 400) seen.add(n)
  }
  let best: number | null = null
  for (const n of [...seen].sort((a, b) => a - b)) {
    let have = 0
    for (let i = 1; i <= n; i++) if (seen.has(i)) have++
    if (n >= 5 && have >= 0.9 * n) best = n
  }
  return best
}

/** The text added to the AI request: what the engineer asked, and (optionally) which balloons to read */
export const guidanceText = (instructions: string | null | undefined, balloons: string[]) => {
  const parts: string[] = []
  if (balloons.length) {
    parts.push(`Read ONLY these balloons and return only their dimensions: ${balloons.join(', ')}. Look over the whole sheet, including every section view and detail, for each of them.`)
  }
  const ins = instructions?.trim()
  if (ins) parts.push(`Instructions from the engineer for this reading (follow them; where they disagree with what is printed, the drawing wins and you add a warning):\n${ins}`)
  return parts.length ? `\n\n<engineer_request>\n${parts.join('\n\n')}\n</engineer_request>` : ''
}
