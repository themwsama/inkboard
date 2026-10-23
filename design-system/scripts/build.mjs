// Rebuilds design-system/tokens.css from tokens.json and components/bundle.js from components/src.
// Usage (from the repo root):  node design-system/scripts/build.mjs
// The bundle step needs esbuild:  npm i -D esbuild@0.24.0  (or: npx --yes esbuild@0.24.0 is used as a fallback)
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url'; import { execFileSync } from 'node:child_process';
const DS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const T = JSON.parse(fs.readFileSync(path.join(DS, 'tokens.json'), 'utf8'));

// ---- tokens.css ----
const themes = T.color.themes.map(t => t.id);
const val = (tok, th) => { const v = typeof tok.value === 'string' ? tok.value : (tok.value[th] ?? tok.value[themes[0]]); const m = /^\{(.+)\}$/.exec(v); return m ? `var(--${m[1]})` : v; };
const themed = [...T.color.tokens, ...(T.shadow?.tokens || [])];
const out = [`/* ${T.name} — generated from tokens.json by design-system/scripts/build.mjs. Do not edit by hand. */`];
for (const [i, th] of themes.entries()) {
  const sel = i === 0 ? `:root, [data-theme="${th}"]` : `[data-theme="${th}"]`;
  out.push(`${sel} {\n${themed.map(t => `  --${t.name}: ${val(t, th)};`).join('\n')}\n}`);
}
// dark also follows the OS when no data-theme is set (the app follows macOS appearance)
out.push(`@media (prefers-color-scheme: dark) {\n  :root:not([data-theme]) {\n${themed.map(t => `    --${t.name}: ${val(t, 'dark')};`).join('\n')}\n  }\n}`);
const flat = [];
for (const fam of Object.keys(T)) if (!['name', 'version', 'color', 'type', 'shadow', 'meta'].includes(fam) && T[fam]?.tokens) for (const t of T[fam].tokens) flat.push(`  --${t.name}: ${t.value};`);
for (const [k, v] of Object.entries(T.type.families)) flat.push(`  --font-${k}: ${v};`);
out.push(`:root {\n${flat.join('\n')}\n}`);
for (const g of T.type.groups) for (const s of g.styles) {
  const decl = [`font-family: var(--font-${s.family || g.family})`, `font-size: ${s.fontSize}`, s.lineHeight && `line-height: ${s.lineHeight}`, s.fontWeight && `font-weight: ${s.fontWeight}`, s.letterSpacing && `letter-spacing: ${s.letterSpacing}`].filter(Boolean);
  out.push(`.${s.name} { ${decl.join('; ')}; }`);
}
for (const f of T.type.fonts) out.push(`@font-face { font-family: "${f.family}"; src: url("./${f.file}") format("woff2"); font-weight: ${f.weight}; font-style: ${f.style || 'normal'}; font-display: swap; }`);
fs.writeFileSync(path.join(DS, 'tokens.css'), out.join('\n\n') + '\n');
console.log('wrote tokens.css');

// ---- components/bundle.js ----
let esbuild;
try { esbuild = await import('esbuild'); } catch { console.log('esbuild not installed — skipping bundle (npm i -D esbuild@0.24.0)'); process.exit(0); }
// tsconfigRaw: the app's tsconfig.json (jsx: react-jsx) would otherwise inline React's jsx runtime.
const r = await esbuild.build({ entryPoints: [path.join(DS, 'components/src/index.jsx')], bundle: true, format: 'iife', minify: true, write: false, jsx: 'transform', jsxFactory: 'React.createElement', jsxFragment: 'React.Fragment', target: 'es2019', legalComments: 'none', tsconfigRaw: '{}' });
const src = fs.readFileSync(path.join(DS, 'components/src/index.jsx'), 'utf8');
const names = [...src.matchAll(/^export function (\w+)/gm)].map(m => m[1]);
const code = r.outputFiles[0].text;
if (/<\/script|<!--/i.test(code)) throw new Error('bundle contains </script or <!--');
fs.writeFileSync(path.join(DS, 'components/bundle.js'), `/* @ds-bundle: ${JSON.stringify({ format: 4, namespace: 'Inkboard', components: names.map(name => ({ name })) })} */\n` + code);
console.log(`wrote components/bundle.js (${names.length} components)`);
