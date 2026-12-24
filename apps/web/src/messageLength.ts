export const MESSAGE_MAX_CHARACTERS = 4000
/** The characters-left counter shows up for the last this many characters. */
export const MESSAGE_COUNTER_THRESHOLD = 200

export function countMessageCharacters(value: string): number {
  return Array.from(value).length
}

export function truncateMessage(value: string, limit: number): string {
  return Array.from(value).slice(0, Math.max(0, limit)).join('')
}
