// Lightweight Markdown for agent replies (05 §9): paragraphs, lists, code blocks, and inline bold,
// italic, code and links. It yields plain data that React renders as text, never as HTML.

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'strong'; text: string }
  | { type: 'em'; text: string }
  | { type: 'link'; text: string; href: string }
  /** A cited video time, `[mm:ss]` or `[h:mm:ss]`, in seconds. */
  | { type: 'time'; text: string; seconds: number }

export type Block =
  { type: 'p'; inlines: Inline[] } | { type: 'ul' | 'ol'; items: Inline[][] } | { type: 'code'; text: string }

const INLINE =
  /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\(([^)\s]+)\)|(?<![\w*])\*([^*\s][^*\n]*?)\*(?![\w*])|(?<!\w)_([^_\s][^_\n]*?)_(?!\w)|\[(?:(\d{1,2}):([0-5]\d):([0-5]\d)|(\d{1,3}):([0-5]\d))\](?!\()/g
const BULLET = /^\s*[-*•]\s+(.*)$/
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/
const FENCE = /^\s*```/

export function parseInline(text: string): Inline[] {
  const out: Inline[] = []
  let last = 0
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0
    if (at > last) out.push({ type: 'text', text: text.slice(last, at) })
    if (m[1] !== undefined) out.push({ type: 'code', text: m[1] })
    else if (m[2] !== undefined) out.push({ type: 'strong', text: m[2] })
    else if (m[3] !== undefined) out.push({ type: 'link', text: m[3], href: m[4] })
    else if (m[5] !== undefined || m[6] !== undefined) out.push({ type: 'em', text: m[5] ?? m[6] })
    else {
      const [h, min, sec] = m[7] !== undefined ? [m[7], m[8], m[9]] : ['0', m[10], m[11]]
      out.push({ type: 'time', text: m[0].slice(1, -1), seconds: Number(h) * 3600 + Number(min) * 60 + Number(sec) })
    }
    last = at + m[0].length
  }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) })
  return out
}

function listKind(line: string): { type: 'ul' | 'ol'; item: string } | null {
  const bullet = BULLET.exec(line)
  if (bullet) return { type: 'ul', item: bullet[1] }
  const numbered = NUMBERED.exec(line)
  return numbered ? { type: 'ol', item: numbered[1] } : null
}

/** Splits a reply into blocks. A code fence still open at the end (mid-stream) holds the rest. */
export function parseMarkdown(text: string): Block[] {
  const blocks: Block[] = []
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  let paragraph: string[] = []
  const flush = () => {
    if (paragraph.length) blocks.push({ type: 'p', inlines: parseInline(paragraph.join('\n')) })
    paragraph = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (FENCE.test(line)) {
      flush()
      const end = lines.findIndex((l, j) => j > i && FENCE.test(l))
      const stop = end === -1 ? lines.length : end
      blocks.push({ type: 'code', text: lines.slice(i + 1, stop).join('\n') })
      i = stop
      continue
    }
    const list = listKind(line)
    if (list) {
      flush()
      const previous = blocks[blocks.length - 1]
      const item = parseInline(list.item)
      if (previous?.type === list.type) blocks[blocks.length - 1] = { ...previous, items: [...previous.items, item] }
      else blocks.push({ type: list.type, items: [item] })
      continue
    }
    if (line.trim() === '') flush()
    else paragraph.push(line)
  }
  flush()
  return blocks
}
