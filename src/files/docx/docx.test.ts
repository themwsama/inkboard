// Word ↔ lined sheets (07 §7): fixture documents read as expected, and sheets → Word → sheets keeps
// every supported format.
import type { JSONContent } from '@tiptap/core'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { INKS } from '../../canvas/palette'
import { HIGHLIGHTS } from '../../richtext/extensions'
import { chainDoc } from '../../shapes/sheet/chainDoc'
import { sheetEditor } from '../../test/tiptap'
import { leftOutNotice, sheetFontOf } from './model'
import { hex6, highlightOfFill, inkOfColor, type DocxPalette } from './palette'
import { readDocx } from './read'
import { writeDocx } from './write'

const FIXTURES = join(__dirname, 'fixtures')
const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)))

/** The palette from the app's tokens, as the app reads it at run time. */
const TOKENS = readFileSync(join(__dirname, '../../app/tokens.css'), 'utf8')
const tokenHex = (name: string) => hex6(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{3,6})`).exec(TOKENS)?.[1])!
const PALETTE: DocxPalette = {
  inks: Object.fromEntries(INKS.map((i) => [i, tokenHex(`ink-${i}`)])) as DocxPalette['inks'],
  highlights: Object.fromEntries(HIGHLIGHTS.map((h) => [h, tokenHex(`hl-${h}`)])) as DocxPalette['highlights'],
}

/** The doc as the sheet editor stores it (schema defaults filled in), so docs compare exactly. */
const canonical = (doc: JSONContent): JSONContent => sheetEditor(doc).getJSON()

const text = (t: string, ...marks: JSONContent['marks'] & object): JSONContent =>
  marks.length ? { type: 'text', text: t, marks } : { type: 'text', text: t }
const p = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content })
const textOf = (node: JSONContent): string =>
  node.text ?? (node.content ?? []).map(textOf).join(node.type === 'doc' ? '\n' : '')

const EVERY_FORMAT: JSONContent = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 1 }, content: [text('Carnot cycle')] },
    p(
      text('An '),
      text('ideal', { type: 'bold' }),
      text(' engine is '),
      text('reversible', { type: 'italic' }),
      text(', '),
      text('lossless', { type: 'underline' }),
      text(' and '),
      text('imaginary', { type: 'strike' }),
      text('.'),
    ),
    { type: 'heading', attrs: { level: 2 }, content: [text('Steps')] },
    p(
      text('marked', { type: 'highlight', attrs: { color: 'var(--hl-yellow)' } }),
      text(' '),
      text('pink', { type: 'highlight', attrs: { color: 'var(--hl-pink)' } }),
      text(' '),
      text('blue ink', { type: 'textStyle', attrs: { color: 'var(--ink-blue)' } }),
      text(' '),
      text('big', { type: 'textStyle', attrs: { fontSize: '20px' } }),
      text(' '),
      text('small red', { type: 'textStyle', attrs: { fontSize: '9px', color: 'var(--ink-red)' } }),
    ),
    {
      type: 'bulletList',
      content: [
        { type: 'listItem', content: [p(text('Isothermal expansion'))] },
        {
          type: 'listItem',
          content: [
            p(text('Adiabatic expansion')),
            { type: 'bulletList', content: [{ type: 'listItem', content: [p(text('no heat flows'))] }] },
          ],
        },
      ],
    },
    {
      type: 'orderedList',
      content: [
        { type: 'listItem', content: [p(text('First'))] },
        { type: 'listItem', content: [p(text('Second'))] },
      ],
    },
    p(text('between the lists')),
    {
      type: 'orderedList',
      attrs: { start: 3 },
      content: [{ type: 'listItem', content: [p(text('Third, numbered again'))] }],
    },
    {
      type: 'taskList',
      content: [
        { type: 'taskItem', attrs: { checked: true }, content: [p(text('Read chapter 4'))] },
        { type: 'taskItem', attrs: { checked: false }, content: [p(text('Problem set'))] },
      ],
    },
    p(
      text('See '),
      text('the article', { type: 'link', attrs: { href: 'https://en.wikipedia.org/wiki/Carnot_cycle' } }),
      text(' & <notes>.'),
    ),
    { type: 'paragraph', attrs: { textAlign: 'center' }, content: [text('Centered')] },
    p(text('one'), { type: 'hardBreak' }, text('two\tthree')),
    { type: 'paragraph' },
  ],
}

describe('sheets → Word → sheets', () => {
  it('keeps every supported format', () => {
    const before = canonical(EVERY_FORMAT)
    const back = readDocx(writeDocx(before, 'serif', PALETTE), PALETTE)
    expect(canonical(back.doc)).toEqual(before)
    expect(back.font).toBe('serif')
    expect(back.leftOut).toEqual([])
  })

  it.each(['sans', 'serif', 'hand'] as const)('keeps the %s sheet font', (font) => {
    expect(readDocx(writeDocx(canonical(EVERY_FORMAT), font, PALETTE), PALETTE).font).toBe(font)
  })

  it('keeps every font size from 6 to 96 px', () => {
    const sizes = Array.from({ length: 91 }, (_, i) => i + 6).filter((px) => px !== 13)
    const doc = canonical({
      type: 'doc',
      content: sizes.map((px) => p(text(`${px}`, { type: 'textStyle', attrs: { fontSize: `${px}px` } }))),
    })
    expect(canonical(readDocx(writeDocx(doc, 'sans', PALETTE), PALETTE).doc)).toEqual(doc)
  })

  it('writes a package Word can open: Letter pages, styles, numbering and links', () => {
    const files = unzipSync(writeDocx(canonical(EVERY_FORMAT), 'sans', PALETTE))
    expect(Object.keys(files).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'word/_rels/document.xml.rels',
      'word/document.xml',
      'word/numbering.xml',
      'word/styles.xml',
    ])
    const doc = strFromU8(files['word/document.xml'])
    expect(doc).toContain('<w:pgSz w:w="12240" w:h="15840"/>')
    expect(doc).toContain('&amp; &lt;notes&gt;.')
    for (const part of Object.values(files)) {
      expect(
        new DOMParser().parseFromString(strFromU8(part), 'application/xml').querySelector('parsererror'),
      ).toBeNull()
    }
    expect(strFromU8(files['word/_rels/document.xml.rels'])).toContain(
      'Target="https://en.wikipedia.org/wiki/Carnot_cycle" TargetMode="External"',
    )
    expect(strFromU8(files['word/styles.xml'])).toContain('w:ascii="Arial"')
  })

  it('exports a chain as one document, joining blocks split across sheets', () => {
    const first = { type: 'doc', content: [p(text('Heat flows from ')), p(text('a long para'))] }
    const second = {
      type: 'doc',
      content: [{ type: 'paragraph', attrs: { continued: true }, content: [text('graph that overflowed')] }],
    }
    const third = { type: 'doc', content: [{ type: 'paragraph' }] }
    const merged = chainDoc([first, second, third])
    expect(merged.content?.map(textOf)).toEqual(['Heat flows from ', 'a long paragraph that overflowed'])
    expect(merged.content?.[1].attrs?.continued).toBeFalsy()
  })

  it('rejoins a list item split across sheets', () => {
    const item = (t: string, continued = false) => ({
      type: 'bulletList',
      content: [{ type: 'listItem', content: [{ type: 'paragraph', attrs: { continued }, content: [text(t)] }] }],
    })
    const merged = chainDoc([
      { type: 'doc', content: [item('one'), item('tw')] },
      { type: 'doc', content: [item('o', true)] },
    ])
    expect(merged.content).toHaveLength(2)
    expect(textOf(merged.content![1])).toBe('two')
  })
})

describe('Word files from other apps', () => {
  it('reads a TextEdit document: big bold lines as headings, typed bullets as lists', () => {
    const { doc, font, leftOut } = readDocx(fixture('textutil.docx'), PALETTE)
    const blocks = canonical(doc).content!
    expect(blocks[0]).toMatchObject({ type: 'heading', attrs: { level: 1 } })
    expect(textOf(blocks[0])).toBe('Carnot cycle')
    expect(blocks[2]).toMatchObject({ type: 'heading', attrs: { level: 2 } })
    const marks = (blocks[1].content ?? []).flatMap((n) => (n.marks ?? []).map((m) => `${n.text}:${m.type}`))
    expect(marks).toEqual(['ideal:bold', 'reversible:italic', 'underlined:underline', 'struck:strike'])
    expect(blocks[3].type).toBe('bulletList')
    expect(textOf(blocks[3])).toBe('Isothermal expansionAdiabatic expansionNo heat')
    expect(blocks[3].content?.[1].content?.[1].type).toBe('bulletList')
    expect(blocks[4].type).toBe('orderedList')
    expect(blocks.find((b) => b.attrs?.textAlign === 'center')).toBeDefined()
    const colored = blocks.flatMap((b) => b.content ?? []).find((n) => n.text === 'Blue words')
    expect(colored?.marks).toEqual([{ type: 'textStyle', attrs: { color: 'var(--ink-blue)', fontSize: null } }])
    const big = blocks.flatMap((b) => b.content ?? []).find((n) => n.text === 'big words')
    expect(big?.marks?.[0].attrs?.fontSize).toBe('29px')
    expect(font).toBe('serif')
    expect(leftOut).toEqual([])
  })

  it('reads a pandoc document and names what it left out', () => {
    const { doc, leftOut } = readDocx(fixture('pandoc.docx'), PALETTE)
    const blocks = canonical(doc).content!
    expect(blocks.map((b) => b.type).slice(0, 5)).toEqual([
      'heading',
      'paragraph',
      'heading',
      'bulletList',
      'orderedList',
    ])
    expect(blocks[3].content?.[1].content?.[1].type).toBe('bulletList')
    const link = blocks.flatMap((b) => b.content ?? []).find((n) => n.marks?.some((m) => m.type === 'link'))
    expect(link?.marks?.find((m) => m.type === 'link')?.attrs?.href).toBe('https://example.com/lab')
    expect(leftOut.sort()).toEqual(['notes', 'tables'])
    expect(leftOutNotice(leftOut)).toBe('footnotes left out · tables became paragraphs')
  })

  it('reads Word and Google Docs features: styles, checkboxes, fields, highlights and shading', () => {
    const { doc, leftOut } = readDocx(handWritten(), PALETTE)
    const blocks = canonical(doc).content!
    expect(blocks[0]).toMatchObject({ type: 'heading', attrs: { level: 1 } })
    expect(blocks[1]).toMatchObject({ type: 'heading', attrs: { level: 2 } })
    expect(blocks[2].type).toBe('taskList')
    expect(blocks[2].content?.map((i) => [i.attrs?.checked, textOf(i)])).toEqual([
      [true, 'Done'],
      [false, 'Open'],
      [true, 'Typed'],
    ])
    const inline = blocks[3].content!
    expect(inline.map((n) => n.text)).toEqual(['field link', ' ', 'yellow', ' ', 'shaded', ' body'])
    expect(inline[0].marks).toEqual([
      { type: 'link', attrs: expect.objectContaining({ href: 'https://docs.google.com/x' }) },
    ])
    expect(inline[2].marks?.[0]).toEqual({ type: 'highlight', attrs: { color: 'var(--hl-yellow)' } })
    expect(inline[4].marks?.[0]).toEqual({ type: 'highlight', attrs: { color: 'var(--hl-green)' } })
    expect(textOf(blocks[4])).toBe('cell one')
    expect(leftOut.sort()).toEqual(['comments', 'headers', 'headings', 'pictures', 'tables'])
  })

  it('refuses bytes that are not a Word document', () => {
    expect(() => readDocx(strToU8('not a zip'), PALETTE)).toThrow("This file isn't a Word document")
    expect(() => readDocx(zipSync({ 'a.txt': strToU8('x') }), PALETTE)).toThrow("This file isn't a Word document")
  })
})

describe('colors and fonts', () => {
  it('maps text colors to the nearest ink, and dark or grey text to plain ink', () => {
    expect(inkOfColor('000000', PALETTE)).toBeNull()
    expect(inkOfColor('595959', PALETTE)).toBeNull()
    expect(inkOfColor('auto', PALETTE)).toBeNull()
    expect(inkOfColor('1155CC', PALETTE)).toBe('blue')
    expect(inkOfColor('FF0000', PALETTE)).toBe('red')
    expect(inkOfColor('38761D', PALETTE)).toBe('green')
    expect(inkOfColor('E69138', PALETTE)).toBe('orange')
  })

  it('maps shading to the nearest highlight; white and grey are not highlights', () => {
    expect(highlightOfFill('FFFF00', PALETTE)).toBe('yellow')
    expect(highlightOfFill('00FFFF', PALETTE)).toBe('blue')
    expect(highlightOfFill('FFFFFF', PALETTE)).toBeNull()
    expect(highlightOfFill('D9D9D9', PALETTE)).toBeNull()
  })

  it('picks the sheet font from the body font', () => {
    expect(sheetFontOf('Times New Roman')).toBe('serif')
    expect(sheetFontOf('Caveat')).toBe('hand')
    expect(sheetFontOf('Open Sans')).toBe('sans')
    expect(sheetFontOf('Calibri')).toBe('sans')
    expect(sheetFontOf(null)).toBe('sans')
  })
})

/**
 * A document written the way Word and Google Docs write these features: heading styles, a Word
 * checkbox content control, a ☐/☑ checklist numbering, a typed ☑, a HYPERLINK field, a named
 * highlight, shading, a table, a picture, a comment, a header and a Heading 3.
 */
function handWritten(): Uint8Array {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
  const W14 = 'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"'
  const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
  const run = (t: string, rPr = '') =>
    `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${t}</w:t></w:r>`
  const body = [
    `<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr>${run('Notes')}</w:p>`,
    `<w:p><w:pPr><w:pStyle w:val="Heading3"/></w:pPr>${run('Smaller')}</w:p>`,
    `<w:p><w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="1"/></w14:checkbox></w:sdtPr><w:sdtContent>${run('☒')}</w:sdtContent></w:sdt>${run(' Done')}</w:p>`,
    `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="7"/></w:numPr></w:pPr>${run('Open')}</w:p>`,
    `<w:p>${run('☑ Typed')}</w:p>`,
    `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> HYPERLINK "https://docs.google.com/x" </w:instrText></w:r>` +
      `<w:r><w:fldChar w:fldCharType="separate"/></w:r>${run('field link', '<w:color w:val="1155CC"/><w:u w:val="single"/>')}` +
      `<w:r><w:fldChar w:fldCharType="end"/></w:r>${run(' ')}${run('yellow', '<w:highlight w:val="yellow"/>')}${run(' ')}` +
      `${run('shaded', '<w:shd w:val="clear" w:color="auto" w:fill="B6D7A8"/>')}${run(' ')}<w:commentRangeStart w:id="0"/>${run('body')}` +
      `<w:r><w:drawing/></w:r></w:p>`,
    `<w:tbl><w:tr><w:tc><w:p>${run('cell one')}</w:p></w:tc></w:tr></w:tbl>`,
    `<w:sectPr><w:headerReference w:type="default" r:id="rIdH"/></w:sectPr>`,
  ].join('')
  const styles =
    `<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:rPr><w:sz w:val="52"/></w:rPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:color w:val="434343"/></w:rPr></w:style>` +
    `</w:styles>`
  const numbering =
    `<w:numbering ${W}><w:abstractNum w:abstractNumId="3"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="☐"/></w:lvl></w:abstractNum>` +
    `<w:num w:numId="7"><w:abstractNumId w:val="3"/></w:num></w:numbering>`
  const rel = (type: string, target: string) =>
    `<Relationship Id="rId${type}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`
  return zipSync({
    '_rels/.rels': strToU8(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel('officeDocument', 'word/document.xml')}</Relationships>`,
    ),
    'word/document.xml': strToU8(`<w:document ${W} ${W14} ${R}><w:body>${body}</w:body></w:document>`),
    'word/_rels/document.xml.rels': strToU8(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel('styles', 'styles.xml')}${rel('numbering', 'numbering.xml')}</Relationships>`,
    ),
    'word/styles.xml': strToU8(styles),
    'word/numbering.xml': strToU8(numbering),
  })
}
