export const MESSAGE_MAX_CHARACTERS = 4000
/** The characters-left counter shows up for the last this many characters. */
export const MESSAGE_COUNTER_THRESHOLD = 200

/** Whether a text shows anything: spaces and characters that draw nothing (like a zero-width space) do not count. */
export function hasVisibleText(value: string): boolean {
  return /[^\s\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}\u2800]/u.test(value)
}

export function countMessageCharacters(value: string): number {
  return Array.from(value).length
}

export function truncateMessage(value: string, limit: number): string {
  return Array.from(value).slice(0, Math.max(0, limit)).join('')
}
