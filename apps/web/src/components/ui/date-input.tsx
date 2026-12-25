// The app's one date box: the browser's own date picker (calendar on desktop and tablet, the phone's wheel on
// mobile) with the app's input style. Same props as Input, without `type`. Values are YYYY-MM-DD; defaults come from
// lib/dates.ts (todayISO — never the UTC date). A year above 9999 cannot be typed (a slipped key gave 5-digit years).
import * as React from 'react'
import { Input, type InputProps } from './input'

export type DateInputProps = Omit<InputProps, 'type'>

export const DateInput = React.forwardRef<HTMLInputElement, DateInputProps>(({ max = '9999-12-31', ...props }, ref) => (
  <Input ref={ref} type="date" max={max} {...props} />
))
DateInput.displayName = 'DateInput'
