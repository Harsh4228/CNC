import { fileURLToPath } from 'url'

/**
 * Where pdf.js finds the standard fonts (for text a PDF names but does not embed). It reads them from disk, so it
 * needs a folder path ending in "/" — a file: URL fails without a word and the text is drawn in a substitute font,
 * with wrong spacing, in the pictures the AI reads and the balloons sit on.
 */
export const standardFontDataUrl = (): string =>
  fileURLToPath(new URL('../../standard_fonts/', import.meta.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs'))).replace(/\\/g, '/')
