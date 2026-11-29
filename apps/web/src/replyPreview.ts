import { parseMessageMarkdown, type MarkdownNode } from './messageMarkdown'

const REPLY_PREFIX_RE = /^>\s*@[^:]+:\s*/s

function parseReplyEnvelope(content: string): { quote: string; body: string } | null {
  if (!content.startsWith('> @')) return null
  const doubleNewline = content.indexOf('\n\n')
  if (doubleNewline < 0) return null
  const quotePart = content.slice(0, doubleNewline).trim()
  const body = content.slice(doubleNewline + 2).trim()
  const match = quotePart.match(/^>\s*@([^:]+):\s*(.*)$/s)
  if (!match) return null
  return { quote: match[2].trim(), body }
}

/** The text a reader sees, without the **bold**, *italic*, ~~strike~~ and `code` markers. */
function plainMarkdownText(content: string): string {
  const flatten = (nodes: MarkdownNode[]): string => nodes.map((node) => (
    'children' in node ? flatten(node.children) : node.text
  )).join('')
  return flatten(parseMessageMarkdown(content))
}

export function cleanReplyQuotePreview(content: string): string {
  let text = plainMarkdownText(content).replace(/\s+/g, ' ').trim()
  for (let i = 0; i < 8; i += 1) {
    const next = text.replace(REPLY_PREFIX_RE, '').trim()
    if (next === text) break
    text = next
  }
  return text
}

export function createReplyContentSnippet(content: string, maxLength = 80): string {
  let text = content.trim()
  for (let i = 0; i < 8; i += 1) {
    const parsed = parseReplyEnvelope(text)
    if (!parsed) break
    text = parsed.body || parsed.quote
  }

  const normalized = cleanReplyQuotePreview(text)
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength)}...` : normalized
}

/**
 * One line of a message as a reader sees it, for lists that quote messages (search results,
 * pinned messages, reports): the reply body without its quote, and no markdown markers or code
 * fences.
 */
export function messagePreviewText(content: string, maxLength = 280): string {
  return createReplyContentSnippet(content, maxLength)
}
