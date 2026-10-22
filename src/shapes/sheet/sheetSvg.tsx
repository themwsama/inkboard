// SVG for PNG/PDF export (04 §8): the paper, its rules and margin, and the text in a foreignObject.
// SVG-as-image cannot read the page's stylesheets, so token values are resolved now and inlined.
import { generateHTML } from '@tiptap/core'
import {
  BODY_FONT_PX,
  H1_FONT_PX,
  H2_FONT_PX,
  LINE_PITCH,
  MARGIN_TOP,
  MARGIN_X,
  PAGE_H,
  PAGE_W,
  WRITING_H,
} from '../../app/constants'
import { token } from '../../canvas/palette'
import { inkboardExtensions } from '../../richtext/extensions'
import type { SheetShape } from './types'

const MARGIN_LINE_X = 72
// React's div props have no xmlns; foreignObject content needs it to render as HTML.
const XHTML = { xmlns: 'http://www.w3.org/1999/xhtml' } as object

function resolveVars(html: string): string {
  return html.replace(/var\(--([a-z0-9-]+)\)/g, (_m, name: string) => token(name))
}

function sheetCss(fontVar: string): string {
  return `
    .s { width:${PAGE_W - 2 * MARGIN_X}px; height:${WRITING_H}px; overflow:hidden; font-family:${token(fontVar)};
         font-size:${BODY_FONT_PX}px; line-height:${LINE_PITCH}px; color:${token('ink-black')}; white-space:pre-wrap; }
    .s p { margin:0; min-height:${LINE_PITCH}px; }
    .s h1 { font-size:${H1_FONT_PX}px; line-height:${2 * LINE_PITCH}px; font-weight:650; margin:0; }
    .s h2 { font-size:${H2_FONT_PX}px; line-height:${2 * LINE_PITCH}px; font-weight:600; margin:0; }
    .s ul, .s ol { margin:0; padding-left:20px; }
    .s ul[data-type=taskList] { list-style:none; padding-left:0; }
    .s li[data-checked] { display:flex; }
    .s li[data-checked] > label { margin:0 8px 0 2px; }
    .s li[data-checked=true] > div { text-decoration:line-through; color:${token('sheet-done')}; }
    .s mark { color:inherit; }
    .s a { color:${token('ink-blue')}; }`
}

export function sheetToSvg(shape: SheetShape) {
  const scale = shape.props.w / PAGE_W
  const fontVar = { sans: 'font-sheet-sans', serif: 'font-sheet-serif', hand: 'font-sheet-hand' }[shape.props.font]
  // The doc is our own schema serialised by ProseMirror (text is escaped); SVG images run no script.
  const html = resolveVars(generateHTML(shape.props.doc, inkboardExtensions))
  const rules = Array.from({ length: WRITING_H / LINE_PITCH }, (_, i) => MARGIN_TOP + (i + 1) * LINE_PITCH - 0.5)
  return (
    <g transform={`scale(${scale})`}>
      <rect width={PAGE_W} height={PAGE_H} rx={2} fill={token('paper')} stroke={token('paper-edge')} />
      {rules.map((y) => (
        <line key={y} x1={0} x2={PAGE_W} y1={y} y2={y} stroke={token('sheet-rule')} strokeWidth={1} />
      ))}
      <line x1={MARGIN_LINE_X + 0.5} x2={MARGIN_LINE_X + 0.5} y1={0} y2={PAGE_H} stroke={token('sheet-margin')} />
      <foreignObject x={MARGIN_X} y={MARGIN_TOP} width={PAGE_W - 2 * MARGIN_X} height={WRITING_H}>
        <div {...XHTML}>
          <style>{sheetCss(fontVar)}</style>
          <div className="s" dangerouslySetInnerHTML={{ __html: html }} />
        </div>
      </foreignObject>
    </g>
  )
}
