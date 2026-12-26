import { Bell, BellOff, BellRing } from 'lucide-react'
import { t } from '../i18n'
import { chooseServerNotifications, chooseVoiceJoins, mute, MUTE_LENGTHS, unmute, type MuteKind } from '../notificationChoices'
import { getServerNotificationPreference, SERVER_NOTIFICATION_PREFERENCE_OPTIONS } from '../notificationPreferences'
import { useAppStore } from '../stores/app'
import { formatTimeoutUntil } from '../timeouts'
import { MenuItem, Submenu } from './Menu'

const isMuted = {
  server: (id: string) => useAppStore.getState().mutedServerIds.includes(id),
  channel: (id: string) => useAppStore.getState().mutedChannelIds.includes(id),
  dm: (id: string) => useAppStore.getState().mutedDmChannelIds.includes(id),
}

/** "Mute …" with the lengths to choose from or, for something muted, the way back. */
export function MuteItem({ kind, id }: { kind: MuteKind; id: string }) {
  const labels = {
    server: [t('Mute server'), t('Unmute server')],
    channel: [t('Mute channel'), t('Unmute channel')],
    dm: [t('Mute conversation'), t('Unmute conversation')],
  }[kind]
  if (isMuted[kind](id)) {
    const endsAt = useAppStore.getState().muteEndsAt[id]
    return (
      <MenuItem
        icon={<Bell size={16} />}
        detail={endsAt && t('Muted until {{time}}', { time: formatTimeoutUntil(new Date(endsAt)) })}
        onSelect={() => { void unmute(kind, id) }}
      >
        {labels[1]}
      </MenuItem>
    )
  }
  return (
    <Submenu icon={<BellOff size={16} />} label={labels[0]}>
      {MUTE_LENGTHS.map(({ minutes, label }) => (
        <MenuItem key={label} onSelect={() => { void mute(kind, id, minutes) }}>{label}</MenuItem>
      ))}
    </Submenu>
  )
}

/** "Tell me when someone joins", for a voice channel. */
export function VoiceJoinsItem({ channelId }: { channelId: string }) {
  const isOn = useAppStore((state) => state.voiceJoinChannelIds.includes(channelId))
  return (
    <MenuItem icon={<BellRing size={16} />} checked={isOn} onSelect={() => { void chooseVoiceJoins(channelId, !isOn) }}>
      {t('Tell me when someone joins')}
    </MenuItem>
  )
}

/** What the messages of one server may alert about. */
export function ServerNotificationsItem({ serverId }: { serverId: string }) {
  const chosen = useAppStore((state) => state.serverNotificationLevels[serverId])
  const own = getServerNotificationPreference()
  return (
    <Submenu icon={<Bell size={16} />} label={t('Notifications')}>
      <MenuItem
        selected={!chosen}
        detail={SERVER_NOTIFICATION_PREFERENCE_OPTIONS.find((option) => option.value === own)?.label}
        onSelect={() => { void chooseServerNotifications(serverId, null) }}
      >
        {t('Same as my settings')}
      </MenuItem>
      {SERVER_NOTIFICATION_PREFERENCE_OPTIONS.map(({ value, label }) => (
        <MenuItem key={value} selected={chosen === value} onSelect={() => { void chooseServerNotifications(serverId, value) }}>{label}</MenuItem>
      ))}
    </Submenu>
  )
}
