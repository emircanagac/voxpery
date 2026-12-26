import { t } from '../i18n'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { Activity, Radio } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { resolveAvatarUrl } from '../api'
import { ROUTES } from '../routes'
import { getSocialActivity, type SocialActivityEntry } from '../socialActivity'
import { canJoinVoice } from '../voiceRooms'
import { joinVoiceChannelInPlace } from './voiceChannelNavigation'
import { pointerAnchor } from '../menuAnchor'
import { FRIENDS_PLACE, openPersonMenu } from '../stores/people'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { useSocketStore } from '../stores/socket'

function ActivityAvatar({ entry }: { entry: SocialActivityEntry }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const url = entry.avatarUrl ? resolveAvatarUrl(entry.avatarUrl) : null
  return <span className="social-activity-avatar" aria-hidden="true">
    {url && url !== failedUrl
      ? <img src={url} alt="" loading="lazy" decoding="async" onError={() => setFailedUrl(url)} />
      : entry.username.slice(0, 1).toUpperCase()}
  </span>
}

export default function SocialActivityPanel() {
  const navigate = useNavigate()
  const userId = useAuthStore(state => state.user?.id)
  const { connected, connectionId } = useSocketStore(useShallow(state => ({ connected: state.isConnected, connectionId: state.connectionId })))
  const source = useAppStore(useShallow(state => ({
    servers: state.servers, channelsByServerId: state.channelsByServerId, friends: state.friends,
    voiceStates: state.voiceStates, voiceStateServerIds: state.voiceStateServerIds,
    voiceControls: state.voiceControls, voiceActivityConnectionIds: state.voiceActivityConnectionIds,
  })))
  const loading = useAppStore(state => state.serversLoading || !state.socialDataReady)
  const joinedChannelId = useAppStore(state => state.joinedVoiceChannelId)
  const joining = useAppStore(state => state.joiningVoiceChannelId !== null)
  const activity = useMemo(() => getSocialActivity(source, userId, connectionId), [source, userId, connectionId])

  const openChannel = (entry: SocialActivityEntry) => {
    if (!useSocketStore.getState().isConnected || useAuthStore.getState().user?.id !== userId) return
    const current = getSocialActivity(useAppStore.getState(), userId, useSocketStore.getState().connectionId)
    if (!current.some(item => item.userId === entry.userId && item.channel.id === entry.channel.id && item.server.id === entry.server.id)) return
    useAppStore.getState().setActiveServer(entry.server.id)
    useAppStore.getState().setActiveChannel(entry.channel.id)
    navigate(ROUTES.servers)
  }

  return <>
    <h2 className="social-activity-title"><Activity size={18} aria-hidden="true" /><span>{t('Friend Activity')}</span></h2>
    <div className="social-activity-body" aria-label={t('Friend activity')}>
      {!connected || loading ? <p className="social-activity-empty" role="status">
        {!connected ? t('Reconnecting to activity...') : t('Loading activity...')}
      </p> : activity.length > 0 ? <section aria-label={t('Friends in voice')}>
        <h3 className="social-activity-heading">{t('Friends in voice')}</h3>
        {activity.map(entry => <div className="social-activity-row" key={entry.userId} onContextMenu={(event) => {
          event.preventDefault()
          openPersonMenu({ user_id: entry.userId, username: entry.username, avatar_url: entry.avatarUrl, status: 'online', role: '' }, FRIENDS_PLACE, pointerAnchor(event))
        }}>
          <button type="button" className="social-activity-channel"
            aria-label={t('Open {{name}}, {{username}} in voice', { name: entry.channel.name, username: entry.username })} title={t('Open channel')} onClick={() => openChannel(entry)}>
            <ActivityAvatar entry={entry} />
            <span className="social-activity-copy">
              <strong title={entry.username}>
                {entry.username}
                {entry.screenSharing && <Radio size={14} role="img" aria-label={t('Screen sharing')} className="social-activity-sharing" />}
              </strong>
              <span title={`${entry.server.name} / ${entry.channel.name}`}>{entry.server.name} / {entry.channel.name}</span>
            </span>
          </button>
          {entry.channel.id !== joinedChannelId && canJoinVoice(entry.channel) && <button type="button" className="social-activity-join"
            aria-label={t('Join {{name}}', { name: entry.channel.name })} disabled={joining}
            onClick={() => void joinVoiceChannelInPlace(entry.channel.id)}>{t('Join')}</button>}
        </div>)}
      </section> : <p className="social-activity-empty">{t('No friends in voice right now.')}</p>}
    </div>
  </>
}
