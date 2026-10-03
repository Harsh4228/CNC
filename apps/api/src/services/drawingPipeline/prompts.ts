/**
 * Prompts are files in apps/api/prompts (LLM_PROMPTS_DIR), read at every run — so a prompt can be improved without
 * a code change or restart. The newest "<name>.v<N>.md" is used unless LLM_EXTRACTION_PROMPT /
 * LLM_VERIFICATION_PROMPT names a file. The version stored with each run = file version + content hash, so an edit
 * of the same file is still told apart.
 *
 * File format: system prompt, then a line "## USER MESSAGE TEMPLATE" and the user message. {{NAME}} placeholders
 * are filled in by the pipeline; HTML comments are maintainer notes and are not sent.
 */
import * as fs from 'fs'
import * as path from 'path'
import { createHash } from 'crypto'
import { AppError } from '@/middleware/errorHandler'

export type PromptName = 'drawing_extraction' | 'drawing_verification'

export interface LoadedPrompt {
  name: PromptName
  file: string
  /** e.g. "drawing_extraction.v1@3f9a0c12be" */
  version: string
  system: string
  userTemplate: string
}

const OVERRIDE: Record<PromptName, string> = {
  drawing_extraction: 'LLM_EXTRACTION_PROMPT',
  drawing_verification: 'LLM_VERIFICATION_PROMPT',
}
const USER_MARK = /^##\s*USER MESSAGE TEMPLATE\s*$/m

export const promptsDir = () => path.resolve(process.env.LLM_PROMPTS_DIR || 'prompts')

export function loadPrompt(name: PromptName): LoadedPrompt {
  const dir = promptsDir()
  let file = process.env[OVERRIDE[name]]?.trim()
  if (!file) {
    const versions = (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
      .map(f => ({ f, v: f.match(new RegExp(`^${name}\\.v(\\d+)\\.md$`))?.[1] }))
      .filter((x): x is { f: string; v: string } => !!x.v)
      .sort((a, b) => Number(b.v) - Number(a.v))
    file = versions[0]?.f
  }
  const full = file ? path.resolve(dir, file) : ''
  if (!file || !fs.existsSync(full)) {
    throw new AppError(`Prompt "${name}" not found — expected ${path.join(dir, `${name}.v1.md`)}${file ? ` (configured: ${file})` : ''}`, 500)
  }
  const content = fs.readFileSync(full, 'utf8')
  const hash = createHash('sha256').update(content).digest('hex').slice(0, 10)
  const clean = content.replace(/<!--[\s\S]*?-->/g, '')
  const mark = clean.match(USER_MARK)
  const system = (mark ? clean.slice(0, mark.index) : clean).trim()
  const userTemplate = mark ? clean.slice(mark.index! + mark[0].length).trim() : '{{TEXT_LAYER}}'
  return { name, file: path.basename(full), version: `${path.basename(full, '.md')}@${hash}`, system, userTemplate }
}

/** Fills {{NAME}} placeholders; unknown ones become empty. */
export const fillTemplate = (template: string, vars: Record<string, string>) =>
  template.replace(/\{\{\s*([A-Z_]+)\s*\}\}/g, (_, k: string) => vars[k] ?? '')
