import type { Attachment } from './types'

/** Playing the videos and sounds of messages: what can be played, and only one at a time. */
export type MediaKind = 'video' | 'audio'

const canPlay = new Map<string, boolean>()

/** Which player opens an attachment; null for other files and formats this browser cannot play. */
export function playableKind(attachment: Attachment): MediaKind | null {
  const type = attachment.type?.toLowerCase() ?? ''
  const kind = type.startsWith('video/') ? 'video' : type.startsWith('audio/') ? 'audio' : null
  // The server gives the address to play from by the id.
  if (!kind || !attachment.id) return null
  let playable = canPlay.get(type)
  if (playable === undefined) {
    playable = !!document.createElement(kind).canPlayType(type)
    canPlay.set(type, playable)
  }
  return playable ? kind : null
}

let current: { element: HTMLMediaElement; attachmentId: string } | null = null

/** Pauses what played before. */
export function mediaStarted(element: HTMLMediaElement, attachmentId: string) {
  if (current && current.element !== element) current.element.pause()
  current = { element, attachmentId }
}

export function mediaRemoved(element: HTMLMediaElement) {
  if (current?.element === element) current = null
}

/** The attachment played last, as long as its player is on the page. */
export const playingAttachmentId = () => current?.attachmentId ?? null
