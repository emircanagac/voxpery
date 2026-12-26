import { useEffect } from 'react'
import { ChevronLeft, MessageSquare, Users, Volume2 } from 'lucide-react'
import { t } from '../i18n'
import type { Channel } from '../types'
import { useAppStore } from '../stores/app'
import { canJoinVoice } from '../voiceRooms'
import type { VoiceJoinStage } from '../webrtc/voiceJoinTiming'
import { prewarmVoiceConnection } from '../webrtc/voiceConnectionPrewarm'
import { formatBadgeCount } from '../formatUnreadBadgeCount'
import { cancelVoiceJoinFromNavigation, joinVoiceChannelFromNavigation } from './voiceChannelNavigation'

/** What a connecting voice join is waiting for, in the user's words. */
const VOICE_JOIN_STAGE_TEXT: Record<VoiceJoinStage, string> = {
  microphoneMs: t('Waiting for your microphone.'),
  processingMs: t('Preparing your microphone.'),
  tokenMs: t('Getting voice access.'),
  turnMs: t('Preparing the connection.'),
  connectionMs: t('Connecting to the voice server.'),
  publicationMs: t('Starting your microphone.'),
}

interface VoiceChannelViewProps {
  channel: Channel
  currentUserId: string | null
  chatOpen: boolean
  onToggleChat: () => void
  onOpenMembers: () => void
  /** Whether the member list shows beside the channel; unset where it opens as a sheet. */
  memberPanelOpen?: boolean
  /** Compact layouts: opens the channel list. */
  onOpenChannelList?: () => void
}

/** A voice channel: its header, and what shows until the user is in it (the call draws the rest over it). */
export default function VoiceChannelView({ channel, currentUserId, chatOpen, onToggleChat, onOpenMembers, memberPanelOpen, onOpenChannelList }: VoiceChannelViewProps) {
  const joinedVoiceChannelId = useAppStore((state) => state.joinedVoiceChannelId)
  const joiningVoiceChannelId = useAppStore((state) => state.joiningVoiceChannelId)
  const voiceJoinStage = useAppStore((state) => state.voiceJoinStage)
  const voiceJoinFailedChannelId = useAppStore((state) => state.voiceJoinFailedChannelId)
  const participantCount = useAppStore((state) => Object.values(state.voiceStates).filter((channelId) => channelId === channel.id).length)
  const unread = useAppStore((state) => state.serverUnreadByChannel[channel.id] ?? 0)
  const mentions = useAppStore((state) => state.serverMentionsByChannel[channel.id] ?? 0)
  // The account is in voice, but on another tab or device rather than this one.
  const elsewhereChannelId = useAppStore((state) => (
    currentUserId && !state.joinedVoiceChannelId ? state.voiceStates[currentUserId] ?? null : null
  ))
  const joined = joinedVoiceChannelId === channel.id
  const joining = joiningVoiceChannelId === channel.id
  const canJoin = canJoinVoice(channel)
  // Opening a voice channel usually comes right before joining it.
  useEffect(() => {
    if (!joined && canJoin) prewarmVoiceConnection()
  }, [canJoin, channel.id, joined])

  const membersLabel = memberPanelOpen === undefined
    ? t('View members')
    : memberPanelOpen ? t('Hide member list') : t('Show member list')
  const chatLabel = chatOpen
    ? t('Close chat')
    : mentions > 0
      ? (mentions === 1 ? t('Open chat, {{count}} mention', { count: mentions }) : t('Open chat, {{count}} mentions', { count: mentions }))
      : unread > 0
        ? (unread === 1 ? t('Open chat, {{count}} unread message', { count: unread }) : t('Open chat, {{count}} unread messages', { count: unread }))
        : t('Open chat')

  return (
    <div className="chat-area">
      <div className="chat-header">
        {onOpenChannelList && (
          <button
            type="button"
            className="chat-header-member-btn chat-header-channels-btn"
            onClick={onOpenChannelList}
            title={t('Channels')}
            aria-label={t('Open channel list')}
          >
            <ChevronLeft size={20} />
          </button>
        )}
        <span className="channel-hash">
          <Volume2 size={20} />
        </span>
        <div className="channel-header-copy">
          <h1 className="channel-title">{channel.name}</h1>
          {channel.description?.trim() && (
            <>
              <span className="channel-description-separator" aria-hidden="true" />
              <span className="channel-description">{channel.description.trim()}</span>
            </>
          )}
        </div>
        <div className="chat-header-right">
          <button
            type="button"
            className="chat-header-member-btn voice-chat-toggle"
            onClick={onToggleChat}
            title={chatOpen ? t('Close chat') : t('Open chat')}
            aria-label={chatLabel}
            aria-pressed={chatOpen}
          >
            <MessageSquare size={17} aria-hidden="true" />
            {!chatOpen && unread > 0 && (
              <span className={`channel-unread-badge${mentions > 0 ? ' channel-unread-badge--mention' : ''}`} aria-hidden="true">
                {mentions > 0 ? `@${formatBadgeCount(mentions)}` : formatBadgeCount(unread)}
              </span>
            )}
          </button>
          <button
            type="button"
            className="chat-header-member-btn"
            onClick={onOpenMembers}
            title={membersLabel}
            aria-label={membersLabel}
            aria-pressed={memberPanelOpen}
          >
            <Users size={17} />
          </button>
        </div>
      </div>
      <div className="voice-focus-panel voice-focus-panel-stage">
        {!joined && (
          <div className="voice-channel-idle">
            <Volume2 size={36} aria-hidden="true" />
            <h2>{participantCount === 0 ? t('No one is here yet') : t('{{voiceParticipantCount}} in voice', { voiceParticipantCount: participantCount })}</h2>
            {joining ? (
              <p role="status">
                {t('Connecting to {{name}}…', { name: channel.name })}
                {voiceJoinStage && <span className="voice-channel-idle-stage"> {VOICE_JOIN_STAGE_TEXT[voiceJoinStage]}</span>}
              </p>
            ) : voiceJoinFailedChannelId === channel.id ? (
              <p role="alert">{t('Could not connect to {{name}}. Check your connection and try again.', { name: channel.name })}</p>
            ) : !canJoin ? (
              <p>{t('You don\'t have permission to connect to this voice channel.')}</p>
            ) : (
              <p>{participantCount === 0 ? t('Join {{name}} to start a conversation.', { name: channel.name }) : t('Join {{name}} to talk with them.', { name: channel.name })}</p>
            )}
            {elsewhereChannelId && (
              <p className="voice-channel-idle-elsewhere" role="status">
                {elsewhereChannelId === channel.id
                  ? t('You are in this channel on another device. Join here to move your call to this device.')
                  : t('You are in voice on another device. Joining here moves your call to this device.')}
              </p>
            )}
            {joining ? (
              // A join that takes too long can be stopped here, not only from the call bar.
              <button
                type="button"
                className="btn btn-secondary"
                aria-label={t('Cancel joining {{name}}', { name: channel.name })}
                onClick={cancelVoiceJoinFromNavigation}
              >
                {t('Cancel')}
              </button>
            ) : canJoin && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!!joiningVoiceChannelId}
                onClick={() => { void joinVoiceChannelFromNavigation(channel.id) }}
              >
                {voiceJoinFailedChannelId === channel.id
                  ? t('Try again')
                  : elsewhereChannelId ? t('Join here') : t('Join voice')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
