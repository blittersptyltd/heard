import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'

const parser = unified().use(remarkParse).use(remarkGfm)
const formattedTypes = new Set([
  'heading',
  'emphasis',
  'strong',
  'delete',
  'inlineCode',
  'code',
  'blockquote',
  'list',
  'table',
  'thematicBreak',
  'break',
  'image',
  'imageReference',
  'linkReference',
])
type Node = {
  type: string
  position?: { start: { offset?: number }; end: { offset?: number } }
  children?: Node[]
}

/** Match the renderer's syntax, without treating ordinary auto-linked URLs as Markdown. */
export function hasMarkdownFormatting(text: string): boolean {
  function formatted(node: Node): boolean {
    if (formattedTypes.has(node.type)) return true
    if (node.type === 'link') {
      const source = text.slice(node.position?.start.offset, node.position?.end.offset)
      if (source.startsWith('[') || source.startsWith('<')) return true
    }
    return node.children?.some(formatted) ?? false
  }
  return formatted(parser.parse(text))
}
