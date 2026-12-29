import { useState } from 'react'
import { AudioLines, Bell, Hash, MessageCircle, MessageSquare, Volume2 } from 'lucide-react'
import { authApi } from '../../api'
import { playVoiceCueStack } from '../../audioCues'
import { t } from '../../i18n'
import {
  SERVER_NOTIFICATION_PREFERENCE_OPTIONS,
  setServerNotificationPreference as persistServerNotificationPreference,
} from '../../notificationPreferences'
import { playMessageNotificationSound } from '../../notificationSound'
import { requestPushNotificationPermission, setPushNotificationsEnabled as persistPushNotificationsEnabled } from '../../pushNotifications'
import { getSoundVolume, setSoundVolume, type SoundKind } from '../../soundVolumes'
import BrowserPushSetting from '../BrowserPushSetting'
import type { UserSettingsWindowProps } from '../UserSettingsWindow'
import { SOUND_KEY } from '../userSettingsShared'
import { SettingsBox, SettingsRow, SettingsSegmented, SettingsSlider, SettingsSwitch } from './SettingsParts'

/** The volume of one kind of the app's own sounds; letting go of the slider plays an example. */
function SoundVolumeRow({ kind, title, description, disabled, playExample }: {
  kind: SoundKind
  title: string
  description: string
  disabled: boolean
  playExample: () => void
}) {
  const [volume, setVolume] = useState(() => getSoundVolume(kind))
  return (
    <SettingsRow icon={kind === 'message' ? <MessageSquare size={18} /> : <AudioLines size={18} />} title={title} description={description} wrapControl>
      <SettingsSlider
        value={volume}
        label={title}
        disabled={disabled}
        onChange={(next) => {
          setVolume(next)
          setSoundVolume(kind, next)
        }}
        onPointerUp={playExample}
        onKeyUp={(event) => { if (event.key !== 'Tab') playExample() }}
      />
      <span className="settings-value">{volume}%</span>
    </SettingsRow>
  )
}

export default function CommunicationSection({
  soundEnabled, setSoundEnabled, desktopRuntime,
  pushNotificationPermission, setPushNotificationPermission, pushNotificationsEnabled, setPushNotificationsEnabledState,
  serverNotificationPreference, setServerNotificationPreferenceState, dmPrivacy, setDmPrivacy, token, setUser, pushToast,
}: UserSettingsWindowProps) {
  const pushOn = pushNotificationsEnabled && pushNotificationPermission === 'granted'
  const pushTitle = desktopRuntime ? t('Desktop notifications') : t('Browser notifications')

  /** The browser's question went away without Allow or Block. */
  const [pushQuestionClosed, setPushQuestionClosed] = useState(false)
  const togglePush = async () => {
    if (pushOn) {
      setPushNotificationsEnabledState(false)
      persistPushNotificationsEnabled(false, true)
      return
    }
    const permission = await requestPushNotificationPermission()
    setPushNotificationPermission(permission)
    setPushQuestionClosed(permission === 'default')
    if (permission === 'granted') {
      setPushNotificationsEnabledState(true)
      persistPushNotificationsEnabled(true, true)
    }
  }

  const changeDmPrivacy = async (next: 'everyone' | 'friends') => {
    const previous = dmPrivacy
    setDmPrivacy(next)
    try {
      setUser(await authApi.updateProfile({ dm_privacy: next }, token ?? null))
    } catch {
      setDmPrivacy(previous)
      pushToast({
        level: 'error',
        title: t('DM privacy update failed'),
        message: t('Could not update DM privacy preference.'),
      })
    }
  }

  return <>
    <SettingsBox title={t('Notifications')}>
      <SettingsRow icon={<Volume2 size={18} />} title={t('Notification sounds')} description={t('For messages, mentions, friend requests and voice channels.')}>
        <SettingsSwitch
          checked={soundEnabled}
          label={t('Notification sounds')}
          onChange={(next) => {
            setSoundEnabled(next)
            localStorage.setItem(SOUND_KEY, next ? '1' : '0')
          }}
        />
      </SettingsRow>
      <SoundVolumeRow
        kind="message"
        title={t('Message sound volume')}
        description={t('Messages, mentions and friend requests.')}
        disabled={!soundEnabled}
        playExample={playMessageNotificationSound}
      />
      <SoundVolumeRow
        kind="voice"
        title={t('Voice sound volume')}
        description={t('Someone joins or leaves, mute and unmute.')}
        disabled={!soundEnabled}
        playExample={() => playVoiceCueStack('join')}
      />
      <SettingsRow
        icon={<Bell size={18} />}
        title={pushTitle}
        description={pushNotificationPermission === 'unsupported'
          ? t('This environment does not support system notifications.')
          : pushNotificationPermission === 'denied'
            ? t('Notifications are blocked in your browser or desktop shell.')
            : pushQuestionClosed
            ? t('Your browser asked, but got no answer, so notifications stay off. Turn this on to be asked again.')
            : desktopRuntime
              ? t('Show a notification when Voxpery is in the background. If none appear, allow notifications for Voxpery in your system settings (Windows: Settings > System > Notifications).')
              : t('Show a notification when Voxpery is in the background.')}
      >
        <SettingsSwitch
          checked={pushOn}
          label={pushTitle}
          disabled={pushNotificationPermission === 'unsupported'}
          onChange={() => void togglePush()}
        />
      </SettingsRow>
      <BrowserPushSetting token={token} pushToast={pushToast} />
      <SettingsRow
        icon={<Hash size={18} />}
        title={t('Server messages')}
        description={t('Which messages may alert you. Muted channels only alert for direct mentions.')}
        wrapControl
      >
        <SettingsSegmented
          label={t('Server messages')}
          value={serverNotificationPreference}
          options={SERVER_NOTIFICATION_PREFERENCE_OPTIONS.map(({ value, label }) => ({ value, label }))}
          onChange={(next) => {
            setServerNotificationPreferenceState(next)
            persistServerNotificationPreference(next)
          }}
        />
      </SettingsRow>
    </SettingsBox>
    <SettingsBox title={t('Privacy')}>
      <SettingsRow
        icon={<MessageCircle size={18} />}
        title={t('Who can send you DMs')}
        description={t('Choose who can start a conversation with you.')}
        wrapControl
      >
        <SettingsSegmented
          label={t('Who can send you DMs')}
          value={dmPrivacy}
          options={[{ value: 'everyone', label: t('Everyone') }, { value: 'friends', label: t('Friends only') }]}
          onChange={(next) => void changeDmPrivacy(next)}
        />
      </SettingsRow>
    </SettingsBox>
  </>
}
