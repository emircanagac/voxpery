/** The words that reach everyone who can see a channel; the server knows the same two. */
export const MASS_MENTIONS = ['everyone', 'here'] as const

const WORD_CHARACTER = /[A-Za-z0-9_]/
const MASS_MENTION = new RegExp(`(^|[^A-Za-z0-9_])@(?:${MASS_MENTIONS.join('|')})(?![A-Za-z0-9_])`, 'i')
const MASS_MENTION_START = new RegExp(`^@(?:${MASS_MENTIONS.join('|')})(?![A-Za-z0-9_])`, 'i')

/** Whether the text notifies everyone. The server breaks these words up for authors who may not use them. */
export function hasMassMention(text: string): boolean {
  return MASS_MENTION.test(text)
}

/** The mass mention a piece of text begins with, unless it is the end of a longer word (`mail@here`). */
export function massMentionAtStart(text: string, textBefore = ''): string | null {
  if (WORD_CHARACTER.test(textBefore.slice(-1))) return null
  return MASS_MENTION_START.exec(text)?.[0] ?? null
}
