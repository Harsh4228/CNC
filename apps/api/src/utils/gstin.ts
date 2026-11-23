// Indian GST numbers (GSTIN): format, state code and the check character, and the state code of a state name.
// A GSTIN is 15 characters: 2-digit state code, the 10-character PAN, entity number, 'Z' (or another letter for
// special registrations) and a check character computed from the first 14 (mod 36). Pure functions, unit-tested.
import { z } from 'zod'

/** GST state / union territory codes (first two digits of a GSTIN) */
export const GST_STATE_CODES: Record<string, string> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya',
  '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '25': 'Daman and Diu', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra',
  '28': 'Andhra Pradesh (before 2014)', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala',
  '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh',
  '38': 'Ladakh', '97': 'Other Territory', '99': 'Centre Jurisdiction',
}

const key = (s: string) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '')
const BY_NAME = new Map<string, string>([
  ...Object.entries(GST_STATE_CODES).filter(([c]) => !['25', '28', '97', '99'].includes(c)).map(([c, n]) => [key(n), c] as [string, string]),
  // Common spellings on challans and customer masters
  ['orissa', '21'], ['pondicherry', '34'], ['newdelhi', '07'], ['nctofdelhi', '07'], ['jandk', '01'], ['jk', '01'],
  ['uttaranchal', '05'], ['andaman', '35'], ['dadraandnagarhaveli', '26'], ['damananddiu', '26'], ['dnhanddd', '26'],
  ['up', '09'], ['mp', '23'], ['ap', '37'], ['tn', '33'], ['wb', '19'], ['gj', '24'], ['mh', '27'], ['ka', '29'],
])

/** State code of a state name ("Maharashtra", "maharashtra ", "MH") — null when not recognised */
export const stateCodeOfName = (state: string | null | undefined): string | null => (state ? BY_NAME.get(key(state)) ?? null : null)

const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
/** The check character of a GSTIN from its first 14 characters */
export const gstinCheckChar = (first14: string): string => {
  let sum = 0
  for (let i = 0; i < 14; i++) {
    const product = CHARS.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2)
    sum += Math.floor(product / 36) + (product % 36)
  }
  return CHARS[(36 - (sum % 36)) % 36]
}

/** What is wrong with a GSTIN (null = valid). Expects it trimmed and upper case. */
export const gstinProblem = (gstin: string): string | null => {
  if (gstin.length !== 15) return `A GST number has 15 characters — this one has ${gstin.length}`
  if (!/^\d{2}[A-Z0-9]{13}$/.test(gstin)) return 'A GST number is the 2-digit state code then 13 letters and digits'
  if (!GST_STATE_CODES[gstin.slice(0, 2)]) return `${gstin.slice(0, 2)} is not a GST state code`
  if (gstinCheckChar(gstin.slice(0, 14)) !== gstin[14]) return 'This GST number has a typo — its last character does not match the rest'
  return null
}

/** Optional GSTIN field: blank → null; spaces removed, upper case; must be a valid GSTIN */
export const optGstin = z.preprocess(
  v => (v === undefined || v === null || (typeof v === 'string' && !v.trim()) ? null : String(v).replace(/\s+/g, '').toUpperCase()),
  z.string().max(15, 'A GST number has 15 characters').nullable().superRefine((v, ctx) => {
    const problem = v ? gstinProblem(v) : null
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
  }),
)
