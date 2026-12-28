// The marks of a drawing with no (or not enough) text layer: found on the picture and read, kept for a while so that
// Auto balloon and Check places on the same file do not read the sheet twice.
import * as fs from 'fs'
import type { DrawingPages } from '@/services/drawingPipeline/pages'
import { detectTextBlobs } from './blobs'
import { readMarks } from './ocr'
import type { TextItem } from './rules'

const KEEP_MS = 30 * 60_000
const cache = new Map<string, { at: number; marks: Promise<TextItem[]> }>()

/** Marks (text-like runs) of the file, with the text of those that could be read. `doc` = the page pictures to read them from. */
export async function sheetMarks(filePath: string, getDoc: () => Promise<DrawingPages>): Promise<TextItem[]> {
  const stat = await fs.promises.stat(filePath).catch(() => null)
  const key = `${filePath}:${stat?.mtimeMs ?? 0}`
  const now = Date.now()
  for (const [k, v] of cache) if (now - v.at > KEEP_MS) cache.delete(k)
  const have = cache.get(key)
  if (have) return have.marks
  const marks = (async () => {
    const found = await detectTextBlobs(filePath)
    if (found.length) await readMarks(await getDoc(), found)
    return found
  })()
  marks.catch(() => cache.delete(key))
  cache.set(key, { at: now, marks })
  return marks
}
