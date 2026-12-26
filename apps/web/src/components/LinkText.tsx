import { parseConversationLink } from '../conversationPaths'
import { useAppStore } from '../stores/app'
import { channelLabel } from '../voiceChat'

/** The text of a link in a message: a channel the reader can see goes by its name, anything else by its address. */
export default function LinkText({ link }: { link: string }) {
  const target = parseConversationLink(link)
  const channel = useAppStore((state) => target && state.channelsByServerId[target.serverId]?.find((entry) => entry.id === target.channelId))
  const server = useAppStore((state) => channel && state.servers.find((entry) => entry.id === channel.server_id))
  if (!channel || !server) return link
  return <span title={link}>{`${server.name} › ${channelLabel(channel)}`}</span>
}
