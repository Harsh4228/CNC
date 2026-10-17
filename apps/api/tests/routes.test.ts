// Run: bun test   (from apps/api) — every route of every module: method, path and how many handlers it runs
// (permission + validation + controller). Moving code between files must leave this unchanged; a changed snapshot
// means a route, a permission check or a validator was added, lost or moved — update it only on purpose
// (bun test --update-snapshots).
import { test, expect } from 'bun:test'
import { Glob } from 'bun'
import path from 'path'

type Layer = { route?: { path: string; methods: Record<string, boolean>; stack: unknown[] } }

const ROOT = path.resolve(import.meta.dir, '../src/modules')
const files = [...new Glob('**/*.routes.ts').scanSync(ROOT)].map((f) => f.replace(/\\/g, '/')).sort()

test('routes of every module stay the same', async () => {
  const all: Record<string, string[]> = {}
  for (const f of files) {
    const mod = await import(path.join(ROOT, f))
    const router = mod.default as { stack: Layer[] }
    all[f] = router.stack
      .filter((l) => l.route)
      .map((l) => `${Object.keys(l.route!.methods).join(',').toUpperCase()} ${l.route!.path}  handlers=${l.route!.stack.length}`)
  }
  expect(all).toMatchSnapshot()
}, 60_000)   // importing every module (exceljs, AI SDK…) takes a few seconds
