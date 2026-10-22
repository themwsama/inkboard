// Fails when app CSS hard-codes a visual value instead of a design token (CLAUDE.md, design-system/IMPLEMENTATION.md):
// colors, durations and easings always; elevation shadows (any layer with a blur), which must be --shadow-* tokens;
// and radii unless the design system's own component CSS (design-system/components/bundle.css) specifies that exact
// declaration. Zero-blur rings and lines in a token color, like the bundle's 1px paper edge, are drawn borders.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname
const SKIP = new Set(['tokens.css'])
const normalize = (value) => value.replace(/\s+/g, ' ').trim()

/** True when any shadow layer has a non-zero blur radius (its third length). */
function hasBlur(value) {
  const layers = value.replace(/var\([^)]*\)/g, 'c').split(',')
  return layers.some((layer) => {
    const lengths = layer.match(/-?(\d*\.)?\d+(px|rem|em)?\b/g) ?? []
    return lengths.length >= 3 && parseFloat(lengths[2]) !== 0
  })
}

const RULES = [
  { name: 'color literal', test: (prop, value) => /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|oklch|lab|lch)\(/i.test(value) },
  { name: 'shadow literal', test: (prop, value) => /(box|text)-shadow$/.test(prop) && hasBlur(value) },
  {
    name: 'radius literal',
    test: (prop, value) => /radius$/.test(prop) && /[1-9]\d*(\.\d+)?(px|rem|em)\b/.test(value),
  },
  {
    name: 'duration literal',
    test: (prop, value) =>
      /^(transition|animation)/.test(prop) && /(^|[\s,(])(\d*\.)?\d+m?s\b/.test(value.replace(/\b0m?s\b/g, '')),
  },
  {
    name: 'easing literal',
    test: (prop, value) => /^(transition|animation)/.test(prop) && /cubic-bezier\(|steps\(/.test(value),
  },
]

function cssFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return cssFiles(path)
    return name.endsWith('.css') && !SKIP.has(name) ? [path] : []
  })
}

function declarations(css) {
  const out = []
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
  const re = /([a-z-]+)\s*:\s*([^;{}]+)[;}]/gi
  for (let m; (m = re.exec(clean));) {
    const line = clean.slice(0, m.index).split('\n').length
    out.push({ prop: m[1].toLowerCase(), value: m[2].trim(), line })
  }
  return out
}

const BUNDLE = new Set(
  declarations(readFileSync(join(ROOT, 'design-system/components/bundle.css'), 'utf8')).map(
    ({ prop, value }) => `${prop}: ${normalize(value)}`,
  ),
)
const fromDesignSystem = (prop, value) => BUNDLE.has(`${prop}: ${normalize(value)}`)
const BUNDLE_OK = new Set(['radius literal'])

const problems = cssFiles(join(ROOT, 'src')).flatMap((file) =>
  declarations(readFileSync(file, 'utf8')).flatMap(({ prop, value, line }) =>
    RULES.filter((r) => r.test(prop, value) && !(BUNDLE_OK.has(r.name) && fromDesignSystem(prop, value))).map(
      (r) => `${relative(ROOT, file)}:${line}  ${r.name}: ${prop}: ${normalize(value)}`,
    ),
  ),
)

if (problems.length) {
  console.error(
    `${problems.length} hard-coded visual value(s); use a token from src/app/tokens.css:\n${problems.join('\n')}`,
  )
  process.exit(1)
}
console.log('CSS literals: ok')
