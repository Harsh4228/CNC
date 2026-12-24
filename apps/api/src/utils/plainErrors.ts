// Validation messages in plain words for the people who read them in a toast or under a field — never the library's
// own wording ("Invalid enum value. Expected 'MATERIAL' | 'SERVICE'…, received ''"). A message written in a schema
// (z.string().min(1, 'Enter the name')) still wins; this only replaces Zod's defaults.
// The web app has the same map (apps/web/src/lib/plainErrors.ts) for its own forms — keep the two in step.
import { ZodIssueCode, type ZodErrorMap } from 'zod'

const REQUIRED = 'Required — please fill this in'

export const plainZodErrors: ZodErrorMap = (issue, ctx) => {
  switch (issue.code) {
    case ZodIssueCode.invalid_type:
      if (issue.received === 'undefined' || issue.received === 'null') return { message: REQUIRED }
      if (issue.expected === 'number' || issue.expected === 'bigint' || issue.received === 'nan') return { message: 'Enter a number' }
      if (issue.expected === 'date') return { message: 'Enter a date' }
      if (issue.expected === 'boolean') return { message: 'Choose yes or no' }
      return { message: 'This value is not valid' }
    case ZodIssueCode.invalid_enum_value:
    case ZodIssueCode.invalid_literal:
    case ZodIssueCode.invalid_union:
    case ZodIssueCode.invalid_union_discriminator:
      return { message: (issue as { received?: unknown }).received === '' ? 'Required — please choose one' : 'Choose one of the options' }
    case ZodIssueCode.too_small:
      if (issue.type === 'string') return { message: Number(issue.minimum) <= 1 ? REQUIRED : `Too short — at least ${issue.minimum} characters` }
      if (issue.type === 'number') return { message: issue.inclusive ? `Must be ${issue.minimum} or more` : `Must be more than ${issue.minimum}` }
      if (issue.type === 'array' || issue.type === 'set') return { message: Number(issue.minimum) <= 1 ? 'Add at least one' : `Add at least ${issue.minimum}` }
      if (issue.type === 'date') return { message: 'This date is too early' }
      break
    case ZodIssueCode.too_big:
      if (issue.type === 'string') return { message: `Too long — at most ${issue.maximum} characters` }
      if (issue.type === 'number') return { message: issue.inclusive ? `Must be ${issue.maximum} or less` : `Must be less than ${issue.maximum}` }
      if (issue.type === 'array' || issue.type === 'set') return { message: `At most ${issue.maximum} allowed` }
      if (issue.type === 'date') return { message: 'This date is too late' }
      break
    case ZodIssueCode.invalid_string:
      if (issue.validation === 'email') return { message: 'Enter a valid e-mail address' }
      if (issue.validation === 'url') return { message: 'Enter a valid web address' }
      if (issue.validation === 'uuid' || issue.validation === 'cuid') return { message: 'Pick it from the list' }
      if (issue.validation === 'datetime' || issue.validation === 'date') return { message: 'Enter a valid date' }
      return { message: 'This is not in the right format' }
    case ZodIssueCode.invalid_date:
      return { message: 'Enter a valid date' }
    case ZodIssueCode.not_multiple_of:
      return { message: `Must be a multiple of ${issue.multipleOf}` }
    case ZodIssueCode.unrecognized_keys:
      return { message: 'Some of the information sent is not expected here' }
  }
  return { message: ctx.defaultError }
}
