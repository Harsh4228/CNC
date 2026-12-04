// Admin → Settings → Company rules: the company's own document numbering, salary rules, attendance rules and
// invoicing defaults. Each group shows what is in force, what the company changed and the platform / built-in
// default it falls back to; "Reset" goes back to the defaults. Storage and resolution: services/companySettings.ts.
import { Request, Response, NextFunction } from 'express'
import { z } from 'zod'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { auditSafely } from '@/modules/auth/audit'
import {
  GROUPS, GROUP_KEYS, COMPANY_ONLY_GROUPS, NUMBERED_DOCUMENTS, GST_DOCUMENTS, rulesOf, companyOverrideOf, platformDefaultOf, saveCompanyRules,
  clearCompanyRules, numberingSchema, type GroupKey, type NumberFormat, type NumberedDocument, type DocPrefixRules,
} from '@/services/companySettings'
import { DEFAULT_SEQUENCES } from '@/utils/sequenceDefaults'
import { DEFAULT_FORMAT, formatNumber, gstNumberProblem, longestNumber } from '@/utils/documentNumber'
import { companyDay } from '@/services/companyClock'

/** A document's full format: the company's choice over the platform's over today's (prefix and padding of its sequence) */
export const fullFormat = (doc: NumberedDocument, ...layers: (Partial<NumberFormat> | undefined)[]): NumberFormat => {
  const seq = DEFAULT_SEQUENCES[doc] ?? { prefix: doc.slice(0, 3), padLength: 5 }
  return Object.assign({ ...DEFAULT_FORMAT, prefix: seq.prefix, padLength: seq.padLength }, ...layers.filter(Boolean))
}

/** Every numbered document with its format and an example number */
const numberingView = async () => {
  const [platform, company, { companyPrefix }] = await Promise.all([platformDefaultOf('numbering'), companyOverrideOf('numbering'), rulesOf('docPrefix')])
  const day = companyDay()
  return (Object.keys(NUMBERED_DOCUMENTS) as NumberedDocument[]).map(doc => {
    const format = fullFormat(doc, platform[doc], company[doc])
    return {
      doc, label: NUMBERED_DOCUMENTS[doc], format, changed: !!company[doc], gst: GST_DOCUMENTS.includes(doc),
      example: formatNumber(format, 42, day, companyPrefix), longest: longestNumber(format, companyPrefix),
    }
  })
}

/** Checks a numbering change: every GST document must stay within 16 characters */
export const numberingProblems = (value: z.infer<typeof numberingSchema>, platform: z.infer<typeof numberingSchema>, companyPrefix = '') =>
  GST_DOCUMENTS.map(doc => {
    const p = gstNumberProblem(fullFormat(doc, platform[doc], value[doc]), companyPrefix)
    return p ? `${NUMBERED_DOCUMENTS[doc]}: ${p}` : null
  }).filter((x): x is string => !!x)

const save = <G extends GroupKey>(g: G) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    const value = req.body as z.infer<(typeof GROUPS)[G]['schema']>
    if (g === 'numbering') {
      const problems = numberingProblems(value as z.infer<typeof numberingSchema>, await platformDefaultOf('numbering'), (await rulesOf('docPrefix')).companyPrefix)
      if (problems.length) throw new AppError(problems.join(' · '), 400)
    }
    if (g === 'docPrefix') {
      // The company prefix goes in front of tax invoices and notes too: they must stay within 16 characters
      const problems = numberingProblems(await companyOverrideOf('numbering'), await platformDefaultOf('numbering'), (value as DocPrefixRules).companyPrefix)
      if (problems.length) throw new AppError(`Company prefix too long: ${problems.join(' · ')}`, 400)
    }
    const before = await companyOverrideOf(g)
    await saveCompanyRules(g, value, req.user?.userId)
    await auditSafely({
      userId: req.user?.userId, action: 'COMPANY_RULES_CHANGED', entityType: 'settings', entityId: null,
      oldValues: { group: g, value: before }, newValues: { group: g, value }, ipAddress: req.ip ?? null,
    })
    success(res, { group: g, rules: await rulesOf(g) }, 'Saved')
  } catch (err) { next(err) }
}

export const companyRulesController = {
  get: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const view: Record<string, unknown> = {}
      for (const g of GROUP_KEYS) {
        if (g === 'numbering') continue
        const [inForce, platform, company] = await Promise.all([rulesOf(g), COMPANY_ONLY_GROUPS.has(g) ? {} : platformDefaultOf(g), companyOverrideOf(g)])
        view[g] = { inForce, defaults: { ...GROUPS[g].defaults, ...platform }, changed: Object.keys(company).length > 0 }
      }
      success(res, { ...view, numbering: await numberingView() })
    } catch (err) { next(err) }
  },
  saveNumbering: save('numbering'),
  saveDocPrefix: save('docPrefix'),
  saveSalary: save('salary'),
  saveAttendance: save('attendance'),
  saveInvoicing: save('invoicing'),
  /** DELETE /company-rules/:group — back to the platform / built-in defaults */
  reset: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const g = req.params.group as GroupKey
      const before = await companyOverrideOf(g)
      await clearCompanyRules(g)
      await auditSafely({
        userId: req.user?.userId, action: 'COMPANY_RULES_RESET', entityType: 'settings', entityId: null,
        oldValues: { group: g, value: before }, ipAddress: req.ip ?? null,
      })
      success(res, { group: g }, 'Back to the defaults')
    } catch (err) { next(err) }
  },
}

export const groupParams = z.object({ group: z.enum(GROUP_KEYS as [GroupKey, ...GroupKey[]]) })
