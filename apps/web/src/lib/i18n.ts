// Language of the operator tablet (English, Gujarati, Hindi). Operators in many job shops do not read English, so
// the tablet sign-in, the operator home and the task screen speak their language. Office screens stay English.
//
// - No library: a dictionary per language in lib/i18n/, English is the fallback for any missing key.
// - `{name}` in a text is replaced by vars.name; plurals use `<key>.one` / `<key>.other` through tp().
// - The language is a per-device choice (a tablet belongs to a machine, not to a person): kept in localStorage,
//   not on the server. Only UI text is translated — codes sent to the server and server messages stay as they are.
import { create } from 'zustand'
import { en } from './i18n/en'
import { gu } from './i18n/gu'
import { hi } from './i18n/hi'

export type Lang = 'en' | 'gu' | 'hi'
export type MessageKey = keyof typeof en
/** A translation: every English key, so the compiler reports a missing one */
export type Dictionary = Record<MessageKey, string>
/** Keys that come in a `.one` / `.other` pair */
export type PluralKey = { [K in MessageKey]: K extends `${infer B}.one` ? B : never }[MessageKey]
export type Vars = Record<string, string | number | null | undefined>

export const LANGS: { code: Lang; label: string; name: string }[] = [
  { code: 'en', label: 'EN', name: 'English' },
  { code: 'gu', label: 'ગુ', name: 'ગુજરાતી' },
  { code: 'hi', label: 'हि', name: 'हिन्दी' },
]

export const DICTIONARIES: Record<Lang, Partial<Dictionary>> = { en, gu, hi }

const STORAGE_KEY = 'cnc-tablet-language'
const isLang = (v: unknown): v is Lang => v === 'en' || v === 'gu' || v === 'hi'

const readLang = (): Lang => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    return isLang(saved) ? saved : 'en'
  } catch {
    return 'en'   // private mode / no storage (tests): English
  }
}

interface LangState {
  lang: Lang
  setLang: (lang: Lang) => void
}

export const useLangStore = create<LangState>((set) => ({
  lang: readLang(),
  setLang: (lang) => {
    try { localStorage.setItem(STORAGE_KEY, lang) } catch { /* private mode: this visit only */ }
    set({ lang })
  },
}))

/** Is this text in the dictionary? (for codes from the server: a status we have no word for shows as it is) */
export const hasKey = (key: string): key is MessageKey => Object.prototype.hasOwnProperty.call(en, key)

const fill = (text: string, vars?: Vars) =>
  vars ? text.replace(/\{(\w+)\}/g, (m, name: string) => (vars[name] === undefined || vars[name] === null ? m : String(vars[name]))) : text

/** Text in a language; English when the language has no (or an empty) text for the key */
export function translate(lang: Lang, key: MessageKey, vars?: Vars): string {
  const text = DICTIONARIES[lang][key] || en[key] || key
  return fill(text, vars)
}

/** Text in the tablet's current language (outside React; components use useT so they redraw on a switch) */
export const t = (key: MessageKey, vars?: Vars) => translate(useLangStore.getState().lang, key, vars)

export interface Translator {
  (key: MessageKey, vars?: Vars): string
  /** Plural: `<key>.one` when n is 1, else `<key>.other`; {n} is filled in */
  p: (key: PluralKey, n: number, vars?: Vars) => string
  lang: Lang
}

export function makeTranslator(lang: Lang): Translator {
  const fn = ((key: MessageKey, vars?: Vars) => translate(lang, key, vars)) as Translator
  fn.p = (key, n, vars) => translate(lang, `${key}.${n === 1 ? 'one' : 'other'}` as MessageKey, { n, ...vars })
  fn.lang = lang
  return fn
}

const translators: Record<Lang, Translator> = { en: makeTranslator('en'), gu: makeTranslator('gu'), hi: makeTranslator('hi') }

/** t() for a component: redraws when the language is switched */
export function useT(): Translator {
  const lang = useLangStore((s) => s.lang)
  return translators[lang]
}
