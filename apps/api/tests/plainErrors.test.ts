import { expect, test } from 'bun:test'
import { z } from 'zod'
import { plainZodErrors } from '../src/utils/plainErrors'

test('API validation answers are plain words, never the library wording', () => {
  const schema = z.object({ vendorType: z.enum(['MATERIAL', 'SERVICE', 'BOTH']), name: z.string().max(5), lines: z.array(z.string()).min(1) })
  const r = schema.safeParse({ vendorType: 'X', name: 'too long name', lines: [] }, { errorMap: plainZodErrors })
  const messages = r.success ? [] : r.error.issues.map((i) => i.message)
  expect(messages).toEqual(['Choose one of the options', 'Too long — at most 5 characters', 'Add at least one'])
})
