import { useEffect, useState } from 'react'
import { groupDmApi, type GroupDmEvent } from '../api/groupDms'
import type { DmChannel } from '../api/contracts'
import { useAuthStore } from '../stores/auth'

/** Who joined and left the open group. Loaded again whenever its members or owner change. */
export function useGroupEvents(channel: DmChannel | null | undefined): GroupDmEvent[] | undefined {
  const token = useAuthStore((state) => state.token)
  const channelId = channel?.is_group ? channel.id : null
  const membership = channelId && [channel?.owner_id, ...(channel?.members ?? []).map((member) => member.id)].join()
  const [loaded, setLoaded] = useState<{ channelId: string; events: GroupDmEvent[] } | null>(null)

  useEffect(() => {
    if (!channelId) return
    let current = true
    groupDmApi.events(channelId, token)
      .then((events) => { if (current) setLoaded({ channelId, events }) })
      .catch(() => { /* The conversation works without these lines; the next change asks again. */ })
    return () => { current = false }
  }, [channelId, membership, token])

  return loaded?.channelId === channelId ? loaded?.events : undefined
}
