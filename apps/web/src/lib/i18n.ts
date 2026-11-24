// Office screens in Gujarati / Hindi (feature #21). A small translation layer, no library: English is the text in
// the code; Gujarati and Hindi are dictionaries keyed by that same English text (i18n/gu.ts, i18n/hi.ts). A text
// without a translation shows in English, so a missing word never breaks a screen.
//
//   const t = useT()            →  t('Work Orders')        →  "વર્ક ઓર્ડર" (gu)
//   t('{n} pcs', { n: 10 })     →  "10 નંગ"                (placeholders in {braces})
//
// The language is each person's own choice on this device (top bar → language), kept in localStorage; the operator
// tablet keeps its own screens. Numbers, codes and dates stay as they are.
import { useSyncExternalStore } from 'react'
import { gu } from './i18n/gu'
import { hi } from './i18n/hi'

export type Lang = 'en' | 'gu' | 'hi'
export const LANGUAGES: { code: Lang; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'gu', label: 'ગુજરાતી' },
  { code: 'hi', label: 'हिंदी' },
]

const DICTS: Record<Exclude<Lang, 'en'>, Record<string, string>> = { gu, hi }
const KEY = 'cnc-language'
const listeners = new Set<() => void>()

const read = (): Lang => {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'gu' || v === 'hi' ? v : 'en'
  } catch { return 'en' }
}
let current: Lang = read()

export const getLang = () => current
export const setLang = (lang: Lang) => {
  current = lang
  try { localStorage.setItem(KEY, lang) } catch { /* private mode: this tab only */ }
  document.documentElement.lang = lang
  listeners.forEach(l => l())
}
if (typeof document !== 'undefined') document.documentElement.lang = current

const fill = (s: string, vars?: Record<string, string | number>) =>
  vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s

/** Translate outside React (toasts built in callbacks, table definitions): uses the language at call time. */
export const translate = (text: string, vars?: Record<string, string | number>, lang: Lang = current) =>
  fill(lang === 'en' ? text : DICTS[lang][text] ?? text, vars)

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

/** The current language; components using it re-render when the person switches. */
export const useLang = () => useSyncExternalStore(subscribe, getLang, () => 'en' as Lang)

/** `t(text, vars?)` in the person's language. */
export const useT = () => {
  const lang = useLang()
  return (text: string, vars?: Record<string, string | number>) => translate(text, vars, lang)
}
