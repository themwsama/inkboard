// Small helpers for reading and writing WordprocessingML. Elements are matched by local name, so
// any namespace prefix a generator picks (Word, Google Docs, Pages, pandoc) reads the same.

/** Parses one part of the package; null when it is missing or not well-formed. */
export function parseXml(text: string | undefined): Document | null {
  if (!text) return null
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  return doc.getElementsByTagName('parsererror').length > 0 ? null : doc
}

export const elements = (parent: Element | Document | null | undefined): Element[] =>
  parent ? (Array.from(parent.childNodes).filter((n) => n.nodeType === 1) as Element[]) : []

export const child = (parent: Element | null | undefined, name: string): Element | null =>
  elements(parent).find((e) => e.localName === name) ?? null

export const children = (parent: Element | null | undefined, name: string): Element[] =>
  elements(parent).filter((e) => e.localName === name)

/** Every descendant with this local name, in document order. */
export function descendants(parent: Element | Document | null | undefined, name: string): Element[] {
  if (!parent) return []
  return (Array.from(parent.getElementsByTagName('*')) as Element[]).filter((e) => e.localName === name)
}

/** An attribute by local name (`w:val`, `val`, `r:id`…). */
export function attr(el: Element | null | undefined, name: string): string | null {
  if (!el) return null
  for (const a of Array.from(el.attributes)) if (a.localName === name) return a.value
  return null
}

/** `w:val` of a child element, e.g. `<w:jc w:val="center"/>`. */
export const childVal = (parent: Element | null | undefined, name: string): string | null =>
  attr(child(parent, name), 'val')

/** An on/off property (`<w:b/>`, `<w:b w:val="0"/>`): undefined when absent. */
export function toggle(parent: Element | null | undefined, name: string): boolean | undefined {
  const el = child(parent, name)
  if (!el) return undefined
  const v = attr(el, 'val')
  return v === null || !['0', 'false', 'off', 'none'].includes(v)
}

export function escapeXml(text: string): string {
  return text.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!)
}

/** Characters XML 1.0 cannot hold at all (control codes other than tab, newline and return). */
export const stripInvalidXml = (text: string) =>
  // eslint-disable-next-line no-control-regex
  text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
