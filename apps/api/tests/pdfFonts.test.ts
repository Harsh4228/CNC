import { expect, test } from 'bun:test'
import * as fs from 'fs'
import { standardFontDataUrl } from '@/services/pdfFonts'

test('the standard fonts folder is a readable path ending in /', () => {
  const dir = standardFontDataUrl()
  expect(dir.startsWith('file:')).toBe(false)
  expect(dir.endsWith('/')).toBe(true)
  expect(fs.existsSync(`${dir}LiberationSans-Regular.ttf`)).toBe(true)
})
