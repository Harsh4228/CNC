// Named parameters and expressions for the modeller. A number in a feature can be an expression ("=width/2 + 3") of the
// part's parameters; changing a parameter moves everything that uses it. Pure functions, no kernel, no eval: the
// expression is read by a small parser of its own (numbers, names, + - * / ^, brackets and a few functions).
// Angles in sin / cos / tan and their inverses are in degrees, like every angle in the modeller.
import type { CadDoc, DocProblem, Feature, Param, Profile } from './cadDoc'
import { sketchLoops, solveSketch } from './cadSketch'
import { getAt, setAt } from './cadFields'

export const MAX_EXPR = 200
export const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/

type Tok = { t: 'num'; v: number } | { t: 'id'; v: string } | { t: 'op'; v: string }

const CONSTANTS: Record<string, number> = { pi: Math.PI }

const rad = (d: number) => d * Math.PI / 180
const deg = (r: number) => r * 180 / Math.PI

const FUNCTIONS: Record<string, { n: number | 'any'; f: (...a: number[]) => number }> = {
  sqrt: { n: 1, f: Math.sqrt }, abs: { n: 1, f: Math.abs }, round: { n: 1, f: Math.round }, floor: { n: 1, f: Math.floor }, ceil: { n: 1, f: Math.ceil },
  sin: { n: 1, f: a => Math.sin(rad(a)) }, cos: { n: 1, f: a => Math.cos(rad(a)) }, tan: { n: 1, f: a => Math.tan(rad(a)) },
  asin: { n: 1, f: a => deg(Math.asin(a)) }, acos: { n: 1, f: a => deg(Math.acos(a)) }, atan: { n: 1, f: a => deg(Math.atan(a)) },
  atan2: { n: 2, f: (y, x) => deg(Math.atan2(y, x)) }, pow: { n: 2, f: Math.pow }, hypot: { n: 2, f: Math.hypot },
  min: { n: 'any', f: Math.min }, max: { n: 'any', f: Math.max },
}

export const FUNCTION_NAMES = Object.keys(FUNCTIONS)
export const RESERVED = new Set([...Object.keys(CONSTANTS), ...FUNCTION_NAMES, '__proto__'])

class ExprError extends Error {}

/** Own keys only: "constructor" or "toString" are not names a part can use */
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k)

function tokenize(src: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (c === ' ' || c === '\t') { i++; continue }
    const num = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i))
    if (num) { out.push({ t: 'num', v: Number(num[0]) }); i += num[0].length; continue }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))
    if (id) { out.push({ t: 'id', v: id[0] }); i += id[0].length; continue }
    if ('+-*/^(),'.includes(c)) { out.push({ t: 'op', v: c }); i++; continue }
    throw new ExprError(`Unexpected "${c}"`)
  }
  return out
}

/** Value of an expression with the given names; throws a plain-words error */
function evaluate(src: string, names: Record<string, number>): number {
  if (src.length > MAX_EXPR) throw new ExprError(`Too long (over ${MAX_EXPR} characters)`)
  const toks = tokenize(src)
  if (toks.length === 0) throw new ExprError('Write a number or an expression')
  let p = 0
  let depth = 0
  const peek = () => toks[p]
  const isOp = (v: string) => peek()?.t === 'op' && (peek() as { v: string }).v === v
  const expectOp = (v: string) => { if (!isOp(v)) throw new ExprError(`Missing "${v}"`); p++ }

  // expr = term { (+|-) term } ; term = unary { (*|/) unary } ; unary = (+|-) unary | power ; power = atom [^ unary]
  function expr(): number {
    let v = term()
    while (isOp('+') || isOp('-')) { const op = (toks[p++] as { v: string }).v; const r = term(); v = op === '+' ? v + r : v - r }
    return v
  }
  function term(): number {
    let v = unary()
    while (isOp('*') || isOp('/')) {
      const op = (toks[p++] as { v: string }).v
      const r = unary()
      if (op === '/' && r === 0) throw new ExprError('Cannot divide by 0')
      v = op === '*' ? v * r : v / r
    }
    return v
  }
  function unary(): number {
    if (isOp('-')) { p++; return -unary() }
    if (isOp('+')) { p++; return unary() }
    return power()
  }
  function power(): number {
    const base = atom()
    if (isOp('^')) { p++; return Math.pow(base, unary()) }
    return base
  }
  function atom(): number {
    const t = toks[p]
    if (!t) throw new ExprError('The expression ends too early')
    p++
    if (t.t === 'num') return t.v
    if (t.t === 'id') {
      if (isOp('(')) {
        const fn = has(FUNCTIONS, t.v) ? FUNCTIONS[t.v] : null
        if (!fn) throw new ExprError(`Unknown function "${t.v}"`)
        p++
        const args: number[] = []
        if (!isOp(')')) {
          do { args.push(expr()) } while (isOp(',') && ++p)
        }
        expectOp(')')
        if (fn.n === 'any' ? args.length < 1 : args.length !== fn.n) throw new ExprError(`${t.v}() takes ${fn.n === 'any' ? 'at least 1 value' : `${fn.n} value${fn.n === 1 ? '' : 's'}`}`)
        return fn.f(...args)
      }
      if (has(names, t.v)) return names[t.v]
      if (has(CONSTANTS, t.v)) return CONSTANTS[t.v]
      throw new ExprError(`Unknown name "${t.v}"`)
    }
    if (t.v === '(') {
      if (++depth > 40) throw new ExprError('Too many brackets inside each other')
      const v = expr()
      expectOp(')')
      depth--
      return v
    }
    throw new ExprError(`Unexpected "${t.v}"`)
  }

  const v = expr()
  if (p < toks.length) throw new ExprError(`Unexpected "${(toks[p] as { v: string | number }).v}"`)
  if (!Number.isFinite(v)) throw new ExprError('The result is not a number')
  return v
}

/** The value of an expression, or the reason it cannot be evaluated */
export function evalExpr(src: string, names: Record<string, number> = {}): { value: number } | { error: string } {
  try { return { value: evaluate(src.trim(), names) } } catch (e) {
    return { error: e instanceof ExprError ? e.message : 'Cannot read this expression' }
  }
}

export interface ParamValues { values: Record<string, number>; errors: Record<string, string> }

/** Parameters in order: each may use the ones above it. A broken one is reported and leaves its name unknown below it. */
export function evalParams(params: Param[] | undefined): ParamValues {
  const values: Record<string, number> = {}
  const errors: Record<string, string> = {}
  const seen = new Set<string>()
  for (const p of params ?? []) {
    if (!NAME_RE.test(p.name)) { errors[p.name] = 'Use letters, digits and _ (not starting with a digit)'; continue }
    if (RESERVED.has(p.name)) { errors[p.name] = `"${p.name}" is already a function or constant`; continue }
    if (seen.has(p.name)) { errors[p.name] = 'Two parameters have this name'; continue }
    seen.add(p.name)
    const r = evalExpr(p.expr, values)
    if ('error' in r) errors[p.name] = r.error
    else values[p.name] = r.value
  }
  return { values, errors }
}

/** A copy of the feature with the expression at a dotted path set (or removed with undefined) */
export function setExprAt<T extends Feature>(f: T, path: string, expr: string | undefined): T {
  const next: Record<string, string> = { ...(f.expr ?? {}) }
  if (expr === undefined) delete next[path]; else next[path] = expr
  return { ...f, expr: Object.keys(next).length ? next : undefined }
}

/** A copy of the feature without the expressions at or under a path (its sketch was replaced, so they no longer point at the same numbers) */
export function dropExprUnder<T extends Feature>(f: T, prefix: string): T {
  if (!f.expr) return f
  const next = Object.fromEntries(Object.entries(f.expr).filter(([k]) => k !== prefix && !k.startsWith(`${prefix}.`)))
  return { ...f, expr: Object.keys(next).length ? next : undefined }
}

export interface Resolved { doc: CadDoc; problems: DocProblem[] }

/** Where a feature keeps its profiles */
export const profilePaths = (f: Feature): string[] =>
  f.type === 'EXTRUDE' || f.type === 'REVOLVE' || f.type === 'SWEEP' ? ['profile'] : f.type === 'LOFT' ? ['sections.0', 'sections.1'] : []

const sketchOf = (f: Feature, path: string) => (getAt(f, path) as Profile | undefined)?.sketch

/** Solve the constrained sketches of a feature: their outline and holes become the profile's loops */
function solveSketches(f: Feature, problems: DocProblem[]): Feature {
  let out = f
  for (const path of profilePaths(f)) {
    const prof = getAt(out, path) as Profile | undefined
    if (!prof?.sketch) continue
    const sol = solveSketch(prof.sketch)
    const loops = sketchLoops(sol)
    if ('error' in loops) { if (!problems.some(x => x.id === f.id)) problems.push({ id: f.id, message: `Sketch: ${loops.error}` }); continue }
    out = setAt(out, path, { ...prof, sketch: sol.def, outer: loops.outer, inner: loops.inner.length ? loops.inner : undefined })
  }
  return out
}

/**
 * Every expression evaluated and its number written into the feature, so the saved tree always holds plain numbers
 * that agree with the parameters. A failing expression keeps the number it had and is reported on its feature.
 */
export function resolveDoc(doc: CadDoc): Resolved {
  const hasExpr = doc.features.some(f => f.expr && Object.keys(f.expr).length)
  const hasSketch = doc.features.some(f => profilePaths(f).some(p => sketchOf(f, p)))
  if (!hasExpr && !hasSketch && !(doc.params?.length)) return { doc, problems: [] }
  const { values } = evalParams(doc.params)
  const problems: DocProblem[] = []
  const features = doc.features.map(f => {
    if (!f.expr && !profilePaths(f).some(p => sketchOf(f, p))) return f
    let out: Feature = f
    for (const [path, src] of Object.entries(f.expr ?? {})) {
      const r = evalExpr(src, values)
      if ('error' in r) { if (!problems.some(x => x.id === f.id)) problems.push({ id: f.id, message: `"${src}": ${r.error}` }); continue }
      if (typeof getAt(out, path) !== 'number' && getAt(out, path) !== null && getAt(out, path) !== undefined) continue // not a number field: ignore a stray key
      if (getAt(out, path) !== r.value) out = setAt(out, path, r.value)
    }
    // Dimensions are now numbers: solve the sketches from them
    return solveSketches(out, problems)
  })
  return { doc: features.some((f, i) => f !== doc.features[i]) ? { ...doc, features } : doc, problems }
}

/** Problems of the parameters themselves, as readable lines (for the parameter table) */
export const paramErrors = (doc: CadDoc) => evalParams(doc.params).errors

/** A name for a new parameter that no other parameter has */
export function nextParamName(params: Param[]): string {
  const used = new Set(params.map(p => p.name))
  for (let i = 1; ; i++) if (!used.has(`p${i}`)) return `p${i}`
}
