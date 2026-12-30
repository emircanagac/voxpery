import type { GroupDmEvent } from './api/groupDms'

/** One line between the messages of a group; people added together share it. */
export interface GroupLine {
  id: string
  kind: GroupDmEvent['kind']
  actor: string | null
  members: string[]
  newOwner: string | null
  createdAt: string
}

/** Lines of one place in the list: above the date of a message's day, above the message, or after the last one. */
export interface GroupLinesAt {
  beforeDay: GroupLine[]
  before: GroupLine[]
  after: GroupLine[]
}

const ADDED_TOGETHER_MS = 1000
const time = (value: string) => new Date(value).getTime()
const day = (value: string) => new Date(value).toDateString()

/**
 * Puts each event at the message it happened before, by that message's index. Without messages
 * every line is at index 0. Events older than the loaded history wait for the messages around them,
 * and so do newer ones while the list shows an older part of the conversation.
 */
export function placeGroupLines(
  events: GroupDmEvent[],
  messages: { created_at: string }[],
  { hasOlder, hasNewer }: { hasOlder: boolean; hasNewer: boolean },
): Map<number, GroupLinesAt> {
  const places = new Map<number, GroupLinesAt>()
  let index = 0
  let last: { line: GroupLine; list: GroupLine[] } | null = null
  for (const event of events) {
    const at = time(event.created_at)
    while (index < messages.length && time(messages[index].created_at) <= at) index += 1
    if ((index === 0 && hasOlder) || (index === messages.length && hasNewer)) continue
    const isLast = index === messages.length
    const row = isLast ? Math.max(0, messages.length - 1) : index
    const place = places.get(row) ?? { beforeDay: [], before: [], after: [] }
    places.set(row, place)
    const list = isLast ? place.after : day(event.created_at) === day(messages[index].created_at) ? place.before : place.beforeDay
    if (last && last.list === list && event.kind === 'added' && last.line.kind === 'added' && last.line.actor === event.actor
      && at - time(last.line.createdAt) < ADDED_TOGETHER_MS) {
      last.line.members.push(event.member)
      continue
    }
    const line: GroupLine = {
      id: event.id, kind: event.kind, actor: event.actor, members: [event.member], newOwner: event.new_owner, createdAt: event.created_at,
    }
    list.push(line)
    last = { line, list }
  }
  return places
}
