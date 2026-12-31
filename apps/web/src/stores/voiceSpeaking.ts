import { useAppStore } from './app'

/**
 * Whether one participant speaks now. A component using it redraws only when that participant
 * starts or stops speaking, instead of the whole channel list or voice stage redrawing for anyone.
 */
export function useIsSpeaking(userId: string | null | undefined, isLocal: boolean): boolean {
  return useAppStore((s) => !s.voiceMediaLost && (isLocal ? s.voiceLocalSpeaking : !!userId && s.voiceSpeakingUserIds.includes(userId)))
}
