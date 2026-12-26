import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { getSocialActivity } from '../socialActivity'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { useSocketStore } from '../stores/socket'

/** Friends in voice channels this person can see, as this connection knows them. */
export function useSocialActivity() {
  const userId = useAuthStore((state) => state.user?.id)
  const connectionId = useSocketStore((state) => state.connectionId)
  const source = useAppStore(useShallow((state) => ({
    servers: state.servers, channelsByServerId: state.channelsByServerId, friends: state.friends,
    voiceStates: state.voiceStates, voiceStateServerIds: state.voiceStateServerIds,
    voiceControls: state.voiceControls, voiceActivityConnectionIds: state.voiceActivityConnectionIds,
  })))
  return useMemo(() => getSocialActivity(source, userId, connectionId), [source, userId, connectionId])
}
