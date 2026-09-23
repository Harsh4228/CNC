export const toDate = (v: unknown): Date | undefined => {
  if (!v) return undefined
  if (v instanceof Date) return v
  const d = new Date(v as string)
  return isNaN(d.getTime()) ? undefined : d
}
