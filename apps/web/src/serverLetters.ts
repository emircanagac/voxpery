import { getLocaleTag } from './i18n'

/** Fills for servers without a picture; white text reads on each of them (contrast 4.5 or more). */
const SERVER_COLORS = ['#b4533a', '#2f7f6b', '#3f63c9', '#7b4fc0', '#9a6a14', '#b03d73', '#27779f', '#5d6b82']

const LETTER = /[\p{L}\p{N}]/u

/** The user-perceived characters of a text, so an emoji or an accented letter stays whole. */
function characters(text: string): string[] {
  if (typeof Intl.Segmenter !== 'function') return Array.from(text)
  return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (part) => part.segment)
}

/** The first letters of the first two words, or the first two letters of a single word. */
export function serverLetters(name: string): string {
  const words = name.trim().split(/[\s\-_./|·]+/u)
    .map((word) => characters(word).filter((character) => LETTER.test(character)))
    .filter((word) => word.length > 0)
  const letters = words.length > 1 ? words[0][0] + words[1][0] : words[0]?.slice(0, 2).join('')
  // A name of symbols or emoji alone is shown by its first one.
  return letters?.toLocaleUpperCase(getLocaleTag()) ?? characters(name.trim())[0] ?? '?'
}

/** The same server has the same color everywhere and for everyone. */
export function serverColor(serverId: string): string {
  let hash = 0
  for (let index = 0; index < serverId.length; index++) {
    hash = (Math.imul(hash, 31) + serverId.charCodeAt(index)) | 0
  }
  return SERVER_COLORS[(hash >>> 0) % SERVER_COLORS.length]
}
