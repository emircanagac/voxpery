import { parseMessageMarkdown, type MarkdownNode } from './messageMarkdown'

const REPLY_PREFIX_RE = /^>\s*@[^:]+:\s*/s
// A shortened quote can end inside the link.
const MEDIA_LINK_RE = /!\[(gif|sticker)\]\(https?:\/\/[^\s)]+(?:\)|$)/gi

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

/**
 * A message's own text: without the quote that clients before 1.0.0 wrote into a reply, and with
 * "GIF" in place of a GIF link. The server prepares reply previews the same way.
 */
export function answeredText(content: string): string {
  let text = content.trimStart()
  for (let i = 0; i < 8; i += 1) {
    const parsed = parseReplyEnvelope(text)
    if (!parsed) break
    text = parsed.body || parsed.quote
  }
  return nameMediaLinks(text).trim()
}

/** "GIF" or "Sticker" in place of the link of one. */
export function nameMediaLinks(text: string): string {
  return text.replace(MEDIA_LINK_RE, (_match, kind: string) => (kind.toLowerCase() === 'gif' ? 'GIF' : 'Sticker'))
}

/** Closes formatting that a shortened text left open, so its marks are not shown. */
function closeFormatting(text: string): string {
  if (!text.endsWith('…')) return text
  const start = text.slice(0, -1)
  if (start.split('```').length % 2 === 0) return `${start}…\n\`\`\``
  const open = ['`', '**', '~~'].find((mark) => start.replace(/```[\s\S]*?```/g, '').split(mark).length % 2 === 0)
  return open ? `${start}…${open}` : text
}

/** The preview of an answered message as a reader sees it, on one line. */
export function replyPreviewText(preview: string): string {
  return cleanReplyQuotePreview(closeFormatting(preview))
}

/**
 * One line of a message as a reader sees it, for lists that quote messages (search results,
 * pinned messages, reports): the reply body without its quote, and no markdown markers or code
 * fences.
 */
export function messagePreviewText(content: string, maxLength = 280): string {
  const text = cleanReplyQuotePreview(answeredText(content))
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text
}
