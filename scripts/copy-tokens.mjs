// Copies design-system/tokens.css to src/app/tokens.css and the bundled fonts to src/assets/fonts/.
// Never edit src/app/tokens.css by hand: change design-system/tokens.json, then run `pnpm tokens`.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const ds = join(root, 'design-system')
const fontsOut = join(root, 'src/assets/fonts')

mkdirSync(fontsOut, { recursive: true })
for (const f of readdirSync(join(ds, 'fonts'))) copyFileSync(join(ds, 'fonts', f), join(fontsOut, f))

const css = readFileSync(join(ds, 'tokens.css'), 'utf8').replaceAll('url("./fonts/', 'url("../assets/fonts/')
const header = '/* Copied from design-system/tokens.css by scripts/copy-tokens.mjs. Do not edit by hand. */\n'
writeFileSync(join(root, 'src/app/tokens.css'), header + css)
console.log('tokens.css and fonts copied')
