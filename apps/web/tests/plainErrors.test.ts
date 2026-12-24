import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { plainZodErrors } from '../src/lib/plainErrors'
import { plainErrorText } from '../src/lib/errors'

describe('messages people can read', () => {
  test('validation messages are plain words, a schema message still wins', () => {
    const vendor = z.object({
      vendorType: z.enum(['MATERIAL', 'SERVICE', 'BOTH']),
      name: z.string().min(1),
      qty: z.coerce.number().min(1),
      email: z.string().email(),
      code: z.string().min(1, 'Enter the code'),
    })
    const r = vendor.safeParse({ vendorType: '', name: '', qty: 'abc', email: 'x', code: '' }, { errorMap: plainZodErrors })
    const messages = r.success ? [] : r.error.issues.map((i) => i.message)
    expect(messages).toEqual(['Required — please choose one', 'Required — please fill this in', 'Enter a number', 'Enter a valid e-mail address', 'Enter the code'])
    expect(messages.join(' ')).not.toMatch(/enum|Expected|received/)
  })

  test('the browser\'s own error texts become plain words; app messages stay', () => {
    expect(plainErrorText('Network Error')).toMatch(/Cannot reach the server/)
    expect(plainErrorText('Request failed with status code 500')).toMatch(/went wrong on our side/)
    expect(plainErrorText('Request failed with status code 403')).toMatch(/not allowed/)
    expect(plainErrorText('timeout of 30000ms exceeded')).toMatch(/took too long/)
    expect(plainErrorText('The picture is too big — use one under 10 MB')).toBe('The picture is too big — use one under 10 MB')
  })
})
