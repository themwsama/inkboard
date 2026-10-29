// Name and slug rules of src-tauri/src/paths.rs, for the fake core.
import type { AppError } from '../types'

const MAX_NAME_CHARS = 120
const FALLBACK_SLUG = 'untitled'

export function invalid(message: string): AppError {
  return { code: 'invalid_input', message }
}

/** Inkboard names are folder names: no `:` either. */
export function validateName(raw: string): string {
  const name = validateTabTitle(raw)
  if (name.includes(':')) throw invalid("A name can't contain / or :")
  return name
}

/** Tab titles may hold `:` (`Video: <title>`): a tab's file is named by its slug. */
export function validateTabTitle(raw: string): string {
  const name = raw.trim()
  if (!name) throw invalid("A name can't be empty")
  if (name.includes('/')) throw invalid("A name can't contain / or :")
  if (name.startsWith('.')) throw invalid("A name can't start with a dot")
  if ([...name].length > MAX_NAME_CHARS) throw invalid('That name is too long')
  return name
}

export function slugify(name: string): string {
  const folded = name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/æ/gi, 'ae')
  const slug = folded
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || FALLBACK_SLUG
}

export function uniqueSlug(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`
    if (!taken.has(candidate)) return candidate
  }
}
