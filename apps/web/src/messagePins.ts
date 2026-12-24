import type { Message } from './types'

/**
 * Applies a `MessagePinUpdated` event to an open pinned list, newest pin first. `message` is the
 * pinned message; without it (it is not loaded here) the list must be read from the server.
 */
export function withPinUpdate<T extends Pick<Message, 'id'>>(
    pins: T[],
    update: { message_id: string; pinned: boolean },
    message: T | undefined,
): T[] {
    const listed = pins.some((pin) => pin.id === update.message_id)
    if (!update.pinned) return listed ? pins.filter((pin) => pin.id !== update.message_id) : pins
    return listed || !message ? pins : [message, ...pins]
}
