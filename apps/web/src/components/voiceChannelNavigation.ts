import { t } from '../i18n'
import { useAppStore } from '../stores/app'
import { useToastStore } from '../stores/toast'

export type VoiceJoinOptions = {
  /** Joins with the microphone off, whatever the user's last choice was. */
  muted?: boolean
  /** The user may move on to another page while the join is connecting. */
  inPlace?: boolean
}

type VoiceJoinWindow = Window & {
  __voxperyManualJoinActive?: boolean
  __voxperyJoinVoice?: (channelId: string, options?: VoiceJoinOptions) => Promise<void>
  __voxperyCancelVoiceJoin?: () => void
}

/** Cancels the voice join that is still connecting; the call bar releases what it captured. */
export function cancelVoiceJoinFromNavigation(): void {
  (window as VoiceJoinWindow).__voxperyCancelVoiceJoin?.()
}

export async function joinVoiceChannelFromNavigation(channelId: string): Promise<void> {
  const store = useAppStore.getState()
  store.setActiveChannel(channelId)
  store.closeMobileSidebar()
  await joinVoiceChannel(channelId)
}

/** Joins a voice channel without leaving the page the user is on. */
export function joinVoiceChannelInPlace(channelId: string, options: { muted?: boolean } = {}): Promise<void> {
  return joinVoiceChannel(channelId, { ...options, inPlace: true })
}

async function joinVoiceChannel(channelId: string, options?: VoiceJoinOptions): Promise<void> {
  const store = useAppStore.getState()
  if (store.joinedVoiceChannelId === channelId) return
  // One join at a time: a second click while connecting is ignored instead of failing.
  if (store.joiningVoiceChannelId) return

  const voiceWindow = window as VoiceJoinWindow
  voiceWindow.__voxperyManualJoinActive = true
  store.setJoiningVoiceChannelId(channelId)
  try {
    if (!voiceWindow.__voxperyJoinVoice) {
      useToastStore.getState().pushToast({
        level: 'error', title: t('Voice Error'), message: t('Voice service is not ready. Please refresh.'),
      })
      return
    }
    await voiceWindow.__voxperyJoinVoice(channelId, options)
  } catch (error) {
    console.error('Voice join failed:', error)
  } finally {
    voiceWindow.__voxperyManualJoinActive = false
    useAppStore.getState().setJoiningVoiceChannelId(null)
  }
}
