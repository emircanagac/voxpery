import { t } from '../i18n'
import { useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react'
import {
  ChevronsUpDown,
  Download,
  ExternalLink,
  Info,
  LogOut,
  MessageSquare,
  Mic,
  Monitor,
  Palette,
  Shield,
  Trash2,
  User,
} from 'lucide-react'
import type { StatusValue } from './StatusIcon'
import { isTauri } from '../secureStorage'
import { authApi, type UserPublic } from '../api'
import ModalSurface from './ModalSurface'
import AvatarImage from './AvatarImage'
import AvatarDrawingPicker from './AvatarDrawingPicker'
import { openExternalUrl } from '../openExternalUrl'
import { SPEAKING_PRESET_KEY, thresholdByPreset, type SpeakingPreset } from '../webrtc/sensitivityThreshold'
import SensitivityBar from './SensitivityBar'
import ThemeSettings from './ThemeSettings'
import ProfileAvatarEditor from './ProfileAvatarEditor'
import { VOICE_MODE_KEY } from '../webrtc/voiceInputProfile'
import type { UpdateResult } from '../updater'
import { openDesktopMediaPermissionSettings } from '../desktopMediaPermissions'
import {
  requestPushNotificationPermission,
  setPushNotificationsEnabled as persistPushNotificationsEnabled,
} from '../pushNotifications'
import {
  SERVER_NOTIFICATION_PREFERENCE_OPTIONS,
  setServerNotificationPreference as persistServerNotificationPreference,
  type ServerNotificationPreference,
} from '../notificationPreferences'
import { ECHO_CANCELLATION_KEY, isStoredEchoCancellationEnabled, type VoiceDeviceOption } from '../voiceDevices'
import { formatGlobalMuteShortcut } from '../globalMuteShortcut'
import { formatPushToTalkKey } from '../globalPushToTalk'
import type { DesktopInputListenerStatus } from '../desktopInputListener'
import { useDesktopUpdateStore } from '../stores/desktopUpdate'
import type { ToastItem } from '../stores/toast'
import CustomServerPanel from './CustomServerPanel'
import BrowserPushSetting from './BrowserPushSetting'
import {
  getInitial,
  INPUT_VOL_KEY,
  NOISE_SUPPRESSION_KEY,
  OUTPUT_VOL_KEY,
  SETTINGS_CHANGED_EVENT,
  SOUND_KEY,
  SPEAKING_THRESHOLD_KEY,
  statusLabel,
  VOXPERY_RELEASES_URL,
  type PhotoLeavePrompt,
  type ProfileImageDraft,
  type ProfileImageUndo,
  type ProfileImageKind,
  type SettingsSection,
  type VoiceDeviceMenu,
} from './userSettingsShared'

/** Everything the settings window reads or changes; the state itself stays in UserBar. */
export type UserSettingsWindowProps = {
  requestCloseSettings: () => void
  activeSettingsSection: SettingsSection
  settingsModalRef: RefObject<HTMLDivElement | null>
  openDeviceMenu: VoiceDeviceMenu | null
  desktopRuntime: boolean
  isMobileViewport: boolean
  changeSettingsSection: (section: SettingsSection) => void
  openAboutPage: () => Promise<void>
  settingsScrollRef: RefObject<HTMLDivElement | null>
  soundEnabled: boolean
  setSoundEnabled: Dispatch<SetStateAction<boolean>>
  pushNotificationPermission: NotificationPermission | "unsupported"
  pushNotificationsEnabled: boolean
  setPushNotificationPermission: Dispatch<SetStateAction<NotificationPermission | "unsupported">>
  setPushNotificationsEnabledState: Dispatch<SetStateAction<boolean>>
  serverNotificationPreference: ServerNotificationPreference
  setServerNotificationPreferenceState: Dispatch<SetStateAction<ServerNotificationPreference>>
  dmPrivacy: "everyone" | "friends"
  setDmPrivacy: Dispatch<SetStateAction<"everyone" | "friends">>
  token: string | null
  setUser: (user: UserPublic) => void
  pushToast: (toast: Omit<ToastItem, "id">, ttlMs?: number | undefined) => void
  microphoneAccessAllowed: boolean
  microphoneRecoveryMessage: string
  showDesktopMicrophoneRecovery: boolean
  voiceDevicesUnlocking: boolean
  refreshVoiceDevices: (unlockLabels?: boolean) => Promise<void>
  microphoneAccessButtonLabel: string
  inputDeviceTriggerRef: RefObject<HTMLButtonElement | null>
  currentInputDevice: VoiceDeviceOption
  voiceDevicesLoading: boolean
  voiceDevicesNeedAccess: boolean
  toggleDeviceMenu: (menu: VoiceDeviceMenu) => void
  outputDeviceTriggerRef: RefObject<HTMLButtonElement | null>
  currentOutputDevice: VoiceDeviceOption
  canSelectOutputDevice: boolean
  inputVolume: number
  setInputVolume: Dispatch<SetStateAction<number>>
  outputVolume: number
  setOutputVolume: Dispatch<SetStateAction<number>>
  speakingThreshold: number
  speakingPreset: SpeakingPreset
  user: UserPublic | null
  setSpeakingThreshold: Dispatch<SetStateAction<number>>
  markVoiceProfileCustom: () => void
  setSpeakingPreset: Dispatch<SetStateAction<SpeakingPreset>>
  noiseSuppressionEnabled: boolean
  setNoiseSuppressionEnabled: Dispatch<SetStateAction<boolean>>
  voiceMode: "voice_activity" | "push_to_talk"
  setVoiceMode: Dispatch<SetStateAction<"voice_activity" | "push_to_talk">>
  pttKey: string
  pttShortcutError: string | null
  capturingPtt: boolean
  setPttShortcutError: Dispatch<SetStateAction<string | null>>
  setCapturingPtt: Dispatch<SetStateAction<boolean>>
  capturingGlobalMuteShortcut: boolean
  globalMuteShortcut: string | null
  globalMuteShortcutError: string | null
  setGlobalMuteShortcutError: Dispatch<SetStateAction<string | null>>
  setCapturingGlobalMuteShortcut: Dispatch<SetStateAction<boolean>>
  desktopInputStatus: DesktopInputListenerStatus | null
  saveGlobalMuteShortcut: (shortcut: string | null) => void
  desktopAppVersion: string | null
  updateChecked: boolean
  updateInfo: UpdateResult | null
  updatesManagedExternally: boolean
  refreshUpdateStatus: (manual?: boolean) => Promise<void>
  updateChecking: boolean
  updateInstalling: boolean
  updateInstallLabel: string
  installDesktopUpdate: () => Promise<void>
  desktopAutostartSupported: boolean
  desktopStartupTargetLabel: string
  desktopAutostartEnabled: boolean
  toggleDesktopAutostart: () => Promise<void>
  desktopAutostartLoading: boolean
  minimizeToTrayOnCloseEnabled: boolean
  toggleMinimizeToTrayOnClose: () => Promise<void>
  minimizeToTrayLoading: boolean
  avatarDraft: ProfileImageDraft | null
  avatarSelectionError: string | null
  profileImageUndo: ProfileImageUndo | null
  avatarInputRef: RefObject<HTMLInputElement | null>
  onPickProfileImage: (kind: ProfileImageKind, files: FileList | null) => void
  avatarSaveRef: RefObject<(() => Promise<boolean>) | null>
  setAvatarDraft: Dispatch<SetStateAction<ProfileImageDraft | null>>
  setAvatarSelectionError: Dispatch<SetStateAction<string | null>>
  updateProfileImage: (kind: ProfileImageKind, dataUrl: string | null, canUndo?: boolean) => Promise<boolean>
  updateMyStatus: (status: "online" | "dnd" | "invisible") => Promise<void>
  statusMessageRow: ReactNode
  statusSaving: boolean
  aboutMe: string
  setAboutMe: Dispatch<SetStateAction<string>>
  saveProfileDetails: () => Promise<void>
  profileDetailsSaving: boolean
  setUsernameEdit: Dispatch<SetStateAction<string>>
  setUsernameError: Dispatch<SetStateAction<string | null>>
  setUsernameAvailable: Dispatch<SetStateAction<boolean | null>>
  setUsernameChecking: Dispatch<SetStateAction<boolean>>
  setUsernameCheckFailed: Dispatch<SetStateAction<boolean>>
  setShowUsernameModal: Dispatch<SetStateAction<boolean>>
  emailVerificationEnabled: boolean
  resendEmailVerification: () => Promise<void>
  emailVerificationSending: boolean
  setEmailEdit: Dispatch<SetStateAction<string>>
  setEmailError: Dispatch<SetStateAction<string | null>>
  setShowEmailModal: Dispatch<SetStateAction<boolean>>
  isGoogleOnlyAccount: boolean
  openPasswordModal: () => Promise<void>
  handleLogout: () => void
  setExportPassword: Dispatch<SetStateAction<string>>
  setExportError: Dispatch<SetStateAction<string | null>>
  setShowExportModal: Dispatch<SetStateAction<boolean>>
  exportingData: boolean
  setDeletePassword: Dispatch<SetStateAction<string>>
  setDeleteConfirm: Dispatch<SetStateAction<string>>
  setDeleteError: Dispatch<SetStateAction<string | null>>
  setShowDeleteModal: Dispatch<SetStateAction<boolean>>
  photoLeavePrompt: PhotoLeavePrompt | null
  setPhotoLeavePrompt: Dispatch<SetStateAction<PhotoLeavePrompt | null>>
  completePhotoLeave: (prompt: PhotoLeavePrompt) => void
  saveAndCompletePhotoLeave: (prompt: PhotoLeavePrompt) => Promise<void>
}

/** The user settings window; its state lives in UserBar, which renders it in a portal. */
export default function UserSettingsWindow(props: UserSettingsWindowProps) {
  const {
    requestCloseSettings,
    activeSettingsSection,
    settingsModalRef,
    openDeviceMenu,
    desktopRuntime,
    isMobileViewport,
    changeSettingsSection,
    openAboutPage,
    settingsScrollRef,
    soundEnabled,
    setSoundEnabled,
    pushNotificationPermission,
    pushNotificationsEnabled,
    setPushNotificationPermission,
    setPushNotificationsEnabledState,
    serverNotificationPreference,
    setServerNotificationPreferenceState,
    dmPrivacy,
    setDmPrivacy,
    token,
    setUser,
    pushToast,
    microphoneAccessAllowed,
    microphoneRecoveryMessage,
    showDesktopMicrophoneRecovery,
    voiceDevicesUnlocking,
    refreshVoiceDevices,
    microphoneAccessButtonLabel,
    inputDeviceTriggerRef,
    currentInputDevice,
    voiceDevicesLoading,
    voiceDevicesNeedAccess,
    toggleDeviceMenu,
    outputDeviceTriggerRef,
    currentOutputDevice,
    canSelectOutputDevice,
    inputVolume,
    setInputVolume,
    outputVolume,
    setOutputVolume,
    speakingThreshold,
    speakingPreset,
    user,
    setSpeakingThreshold,
    markVoiceProfileCustom,
    setSpeakingPreset,
    noiseSuppressionEnabled,
    setNoiseSuppressionEnabled,
    voiceMode,
    setVoiceMode,
    pttKey,
    pttShortcutError,
    capturingPtt,
    setPttShortcutError,
    setCapturingPtt,
    capturingGlobalMuteShortcut,
    globalMuteShortcut,
    globalMuteShortcutError,
    setGlobalMuteShortcutError,
    setCapturingGlobalMuteShortcut,
    desktopInputStatus,
    saveGlobalMuteShortcut,
    desktopAppVersion,
    updateChecked,
    updateInfo,
    updatesManagedExternally,
    refreshUpdateStatus,
    updateChecking,
    updateInstalling,
    updateInstallLabel,
    installDesktopUpdate,
    desktopAutostartSupported,
    desktopStartupTargetLabel,
    desktopAutostartEnabled,
    toggleDesktopAutostart,
    desktopAutostartLoading,
    minimizeToTrayOnCloseEnabled,
    toggleMinimizeToTrayOnClose,
    minimizeToTrayLoading,
    avatarDraft,
    avatarSelectionError,
    profileImageUndo,
    avatarInputRef,
    onPickProfileImage,
    avatarSaveRef,
    setAvatarDraft,
    setAvatarSelectionError,
    updateProfileImage,
    updateMyStatus,
    statusMessageRow,
    statusSaving,
    aboutMe,
    setAboutMe,
    saveProfileDetails,
    profileDetailsSaving,
    setUsernameEdit,
    setUsernameError,
    setUsernameAvailable,
    setUsernameChecking,
    setUsernameCheckFailed,
    setShowUsernameModal,
    emailVerificationEnabled,
    resendEmailVerification,
    emailVerificationSending,
    setEmailEdit,
    setEmailError,
    setShowEmailModal,
    isGoogleOnlyAccount,
    openPasswordModal,
    handleLogout,
    setExportPassword,
    setExportError,
    setShowExportModal,
    exportingData,
    setDeletePassword,
    setDeleteConfirm,
    setDeleteError,
    setShowDeleteModal,
    photoLeavePrompt,
    setPhotoLeavePrompt,
    completePhotoLeave,
    saveAndCompletePhotoLeave,
  } = props
  const updateReady = useDesktopUpdateStore((state) => !!updateInfo?.available && state.readyVersion === updateInfo.version)
  const [echoCancellationEnabled, setEchoCancellationEnabled] = useState(isStoredEchoCancellationEnabled)
  const [drawingsOpen, setDrawingsOpen] = useState(false)
  const pickingRef = useRef<ProfileImageKind>('avatar')
  const pickImage = (kind: ProfileImageKind) => {
    pickingRef.current = kind
    avatarInputRef.current?.click()
  }
  const draftIsBanner = avatarDraft?.kind === 'banner'
  // Over a banner the row beside the photo is free; the name and status take the row below it.
  const photoActionsBesidePhoto = !!user?.banner_url && !isMobileViewport
  const photoActions = (
    <div className="user-profile-preview-actions">
      <div className="user-profile-preview-action-group" role="group" aria-label={t('Profile photo')}>
        <button type="button" className="user-toggle account-action-btn" onClick={() => pickImage('avatar')}>
          {user?.avatar_url ? t('Change photo') : t('Upload')}
        </button>
        <button type="button" className="user-toggle account-action-btn" aria-expanded={drawingsOpen}
          aria-controls={drawingsOpen ? 'profile-avatar-drawings' : undefined}
          onClick={() => setDrawingsOpen((open) => !open)}>
          {t('Drawings')}
        </button>
        {user?.avatar_url && (
          <button type="button" className="user-toggle account-action-btn" onClick={() => void updateProfileImage('avatar', null)}>
            {t('Remove photo')}
          </button>
        )}
      </div>
      {!user?.banner_url && (
        <button type="button" className="user-toggle account-action-btn" onClick={() => pickImage('banner')}>
          {t('Add banner')}
        </button>
      )}
      {/* Sits under the photo actions on desktop so errors never move the profile. */}
      <div className="profile-avatar-selection-feedback profile-avatar-selection-feedback--inline" aria-live="polite">
        {avatarSelectionError && <p role="alert">{avatarSelectionError && t(avatarSelectionError)}</p>}
      </div>
    </div>
  )
  return (
    <div className="modal-overlay" onMouseDown={requestCloseSettings}>
      <div
        className={`modal user-settings-modal ${activeSettingsSection === 'voice' ? 'user-settings-modal--voice' : ''}`}
        ref={settingsModalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="user-settings-title"
        aria-owns={openDeviceMenu ? 'settings-voice-device-menu' : undefined}
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="user-settings-header">
          <div className="user-settings-header-copy">
            <h2 id="user-settings-title">{t('Settings')}</h2>
            <p className="user-settings-subtitle">
              {desktopRuntime
                ? t('Manage your account, appearance, communication, voice, desktop, and privacy preferences.')
                : t('Manage your account, appearance, communication, voice, and privacy preferences.')}
            </p>
          </div>
        </header>
        <div className="user-settings-body">
          <nav className="user-settings-nav" aria-label={t('Settings sections')}>
            {isMobileViewport ? (
              <>
                <select
                  className="user-select user-settings-section-select"
                  aria-label={t('Settings section')}
                  value={activeSettingsSection}
                  onChange={(event) => changeSettingsSection(event.target.value as SettingsSection)}
                >
                  <option value="profile">{t('Profile')}</option>
                  <option value="appearance">{t('Appearance')}</option>
                  <option value="communication">{t('Communication')}</option>
                  <option value="voice">{t('Voice & Microphone')}</option>
                  <option value="privacy">{t('Privacy & Data')}</option>
                  {desktopRuntime && <option value="desktop">{t('Desktop')}</option>}
                </select>
                <button
                  type="button"
                  className="user-settings-about-btn"
                  aria-label={t('About Voxpery')}
                  title={t('Open the Voxpery website')}
                  onClick={() => void openAboutPage()}
                >
                  <Info size={18} aria-hidden="true" />
                </button>
              </>
            ) : (
            <>
            <button
              type="button"
              className={`user-settings-nav__item ${activeSettingsSection === 'profile' ? 'user-settings-nav__item--active' : ''}`}
              aria-current={activeSettingsSection === 'profile' ? 'true' : undefined}
              onClick={() => changeSettingsSection('profile')}
            >
              <User size={16} />
              <span>{t('Profile')}</span>
            </button>
            <button
              type="button"
              className={`user-settings-nav__item ${activeSettingsSection === 'appearance' ? 'user-settings-nav__item--active' : ''}`}
              aria-current={activeSettingsSection === 'appearance' ? 'true' : undefined}
              onClick={() => changeSettingsSection('appearance')}
            >
              <Palette size={16} />
              <span>{t('Appearance')}</span>
            </button>
            <button
              type="button"
              className={`user-settings-nav__item ${activeSettingsSection === 'communication' ? 'user-settings-nav__item--active' : ''}`}
              aria-current={activeSettingsSection === 'communication' ? 'true' : undefined}
              onClick={() => changeSettingsSection('communication')}
            >
              <MessageSquare size={16} />
              <span>{t('Communication')}</span>
            </button>
            <button
              type="button"
              className={`user-settings-nav__item ${activeSettingsSection === 'voice' ? 'user-settings-nav__item--active' : ''}`}
              aria-current={activeSettingsSection === 'voice' ? 'true' : undefined}
              onClick={() => changeSettingsSection('voice')}
            >
              <Mic size={16} />
              <span>{t('Voice & Microphone')}</span>
            </button>
            <button
              type="button"
              className={`user-settings-nav__item ${activeSettingsSection === 'privacy' ? 'user-settings-nav__item--active' : ''}`}
              aria-current={activeSettingsSection === 'privacy' ? 'true' : undefined}
              onClick={() => changeSettingsSection('privacy')}
            >
              <Shield size={16} />
              <span>{t('Privacy & Data')}</span>
            </button>
            {isTauri() && (
              <button
                type="button"
                className={`user-settings-nav__item ${activeSettingsSection === 'desktop' ? 'user-settings-nav__item--active' : ''}`}
                aria-current={activeSettingsSection === 'desktop' ? 'true' : undefined}
                onClick={() => changeSettingsSection('desktop')}
              >
                <Monitor size={16} />
                <span>{t('Desktop')}</span>
              </button>
            )}
            <div className="user-settings-nav__footer">
              <button
                type="button"
                className="user-settings-nav__item user-settings-nav__item--external"
                onClick={() => void openAboutPage()}
                title={t('Open the Voxpery website')}
              >
                <Info size={16} aria-hidden="true" />
                <span>{t('About Voxpery')}</span>
                <ExternalLink size={14} aria-hidden="true" />
              </button>
            </div>
            </>
            )}
          </nav>
          <div className="user-settings-scroll" ref={settingsScrollRef}>
          {activeSettingsSection === 'appearance' && <ThemeSettings />}
          {activeSettingsSection === 'communication' && (
          <section className="user-settings-section">
            <h3 className="user-settings-section-title">{t('Communication')}</h3>
            <div className="user-setting-row user-setting-row--span-two">
              <div>
                <div className="user-setting-title">{t('Notification sounds')}</div>
                <div className="user-setting-desc">{t('Play alert sounds for direct messages, mentions, and friend requests.')}</div>
              </div>
              <button
                type="button"
                className={`user-toggle ${soundEnabled ? 'active' : ''}`}
                aria-label={t('Notification sounds')}
                aria-pressed={soundEnabled}
                onClick={() => {
                  const next = !soundEnabled
                  setSoundEnabled(next)
                  localStorage.setItem(SOUND_KEY, next ? '1' : '0')
                }}
              >
                {soundEnabled ? t('On') : t('Off')}
              </button>
            </div>
            <div className="user-setting-row user-setting-row--span-two">
              <div>
                <div className="user-setting-title">
                  {desktopRuntime ? t('Desktop notifications') : t('Browser notifications')}
                </div>
                <div className="user-setting-desc">
                  {pushNotificationPermission === 'unsupported'
                    ? t('This environment does not support system notifications.')
                    : pushNotificationPermission === 'denied'
                      ? t('Notifications are blocked in your browser or desktop shell.')
                      : desktopRuntime
                        ? t('Show system notifications for direct messages, friend requests, and selected server messages. If none appear, allow notifications for Voxpery in your system settings (Windows: Settings > System > Notifications).')
                        : t('Show browser notifications for direct messages, friend requests, and selected server messages.')}
                </div>
              </div>
              <button
                type="button"
                className={`user-toggle ${pushNotificationsEnabled && pushNotificationPermission !== 'unsupported' && pushNotificationPermission !== 'denied' ? 'active' : ''}`}
                aria-label={desktopRuntime ? t('Desktop notifications') : t('Browser notifications')}
                aria-pressed={pushNotificationsEnabled && pushNotificationPermission !== 'unsupported' && pushNotificationPermission !== 'denied'}
                disabled={pushNotificationPermission === 'unsupported'}
                onClick={async () => {
                  if (!pushNotificationsEnabled || pushNotificationPermission !== 'granted') {
                    const permission = await requestPushNotificationPermission()
                    setPushNotificationPermission(permission)
                    if (permission === 'granted') {
                      setPushNotificationsEnabledState(true)
                      persistPushNotificationsEnabled(true, true)
                    }
                    return
                  }
                  setPushNotificationsEnabledState(false)
                  persistPushNotificationsEnabled(false, true)
                }}
              >
                {pushNotificationPermission === 'unsupported'
                  ? 'N/A'
                  : pushNotificationPermission === 'denied'
                    ? t('Blocked')
                    : pushNotificationsEnabled
                      ? t('On')
                      : t('Off')}
              </button>
            </div>
            <BrowserPushSetting token={token} pushToast={pushToast} />
            <div className="user-setting-row user-setting-row--span-two">
              <div>
                <div className="user-setting-title">{t('Server message notifications')}</div>
                <div className="user-setting-desc">
                  {t('Choose which server messages can play sounds or show browser notifications. Muted channels only alert for direct mentions.')}
                </div>
              </div>
              <select
                className="user-select"
                value={serverNotificationPreference}
                aria-label={t('Server message notifications')}
                onChange={(e) => {
                  const next = e.target.value as ServerNotificationPreference
                  setServerNotificationPreferenceState(next)
                  persistServerNotificationPreference(next)
                }}
              >
                {SERVER_NOTIFICATION_PREFERENCE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="user-setting-row user-setting-row--span-two">
              <div>
                <div className="user-setting-title">{t('Who can send you DMs')}</div>
                <div className="user-setting-desc">{t('Who can start a DM with you.')}</div>
              </div>
              <select
                className="user-select"
                value={dmPrivacy}
                aria-label={t('Who can send you DMs')}
                onChange={async (e) => {
                  const previous = dmPrivacy
                  const next = e.target.value as 'everyone' | 'friends'
                  setDmPrivacy(next)
                  try {
                    const updated = await authApi.updateProfile({ dm_privacy: next }, token ?? null)
                    setUser(updated)
                  } catch {
                    setDmPrivacy(previous)
                    pushToast({
                      level: 'error',
                      title: t('DM privacy update failed'),
                      message: t('Could not update DM privacy preference.'),
                    })
                  }
                }}
              >
                <option value="everyone">{t('Everyone')}</option>
                <option value="friends">{t('Friends only')}</option>
              </select>
            </div>
          </section>
          )}
          {activeSettingsSection === 'voice' && (
          <section className="user-settings-section user-settings-section--voice">
            <h3 className="user-settings-section-title">{t('Voice & Microphone')}</h3>
            <div className="voice-settings-block">
              <div className="voice-settings-block__title">{t('Audio devices')}</div>
              {!microphoneAccessAllowed && (
                <div className="voice-settings-banner">
                  <span>{microphoneRecoveryMessage}</span>
                  {showDesktopMicrophoneRecovery && (
                    <button
                      type="button"
                      className="user-toggle account-action-btn"
                      onClick={async () => {
                        const opened = await openDesktopMediaPermissionSettings('microphone')
                        if (!opened) {
                          pushToast({
                            level: 'info',
                            title: t('Open privacy settings'),
                            message: microphoneRecoveryMessage,
                          })
                        }
                      }}
                    >
                      {t('Open settings')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="user-toggle account-action-btn"
                    disabled={voiceDevicesUnlocking}
                    onClick={() => void refreshVoiceDevices(true)}
                  >
                    {voiceDevicesUnlocking ? t('Allowing…') : microphoneAccessButtonLabel}
                  </button>
                </div>
              )}
              <div className="voice-settings-grid voice-settings-grid--two voice-settings-grid--audio">
                <div className="user-setting-row">
                  <div>
                    <div className="user-setting-title">{t('Microphone')}</div>
                  </div>
                  <div className="user-setting-actions user-setting-actions--device">
                    <button
                      ref={inputDeviceTriggerRef}
                      type="button"
                      className={`device-select-trigger ${openDeviceMenu === 'input' ? 'is-open' : ''}`}
                      aria-haspopup="listbox"
                      aria-expanded={openDeviceMenu === 'input'}
                      aria-controls="settings-voice-device-menu"
                      title={currentInputDevice.fullLabel}
                      disabled={voiceDevicesLoading || voiceDevicesUnlocking || voiceDevicesNeedAccess}
                      onClick={() => toggleDeviceMenu('input')}
                    >
                      <span className="device-select-trigger__label">{currentInputDevice.label}</span>
                      <ChevronsUpDown size={15} strokeWidth={1.9} />
                    </button>
                  </div>
                </div>
                <div className="user-setting-row">
                  <div>
                    <div className="user-setting-title">{t('Speaker')}</div>
                  </div>
                  <div className="user-setting-actions user-setting-actions--device">
                    <button
                      ref={outputDeviceTriggerRef}
                      type="button"
                      className={`device-select-trigger ${openDeviceMenu === 'output' ? 'is-open' : ''}`}
                      aria-haspopup="listbox"
                      aria-expanded={openDeviceMenu === 'output'}
                      aria-controls="settings-voice-device-menu"
                      title={currentOutputDevice.fullLabel}
                      disabled={voiceDevicesLoading || voiceDevicesUnlocking || voiceDevicesNeedAccess || !canSelectOutputDevice}
                      onClick={() => toggleDeviceMenu('output')}
                    >
                      <span className="device-select-trigger__label">{currentOutputDevice.label}</span>
                      <ChevronsUpDown size={15} strokeWidth={1.9} />
                    </button>
                  </div>
                </div>
                <div className="user-setting-row">
                  <div>
                    <div className="user-setting-title">
                      {t('Input volume')}
                      <span className="voice-settings-inline-value">{inputVolume}%</span>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={100}
                    value={inputVolume}
                    aria-label={t('Input volume')}
                    aria-valuetext={`${inputVolume}%`}
                    className="user-slider"
                    onChange={(e) => {
                      const next = Number(e.target.value)
                      setInputVolume(next)
                      localStorage.setItem(INPUT_VOL_KEY, String(next))
                      window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT))
                    }}
                  />
                </div>
                <div className="user-setting-row">
                  <div>
                    <div className="user-setting-title">
                      {t('Output volume')}
                      <span className="voice-settings-inline-value">{outputVolume}%</span>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={100}
                    value={outputVolume}
                    aria-label={t('Output volume')}
                    aria-valuetext={`${outputVolume}%`}
                    className="user-slider"
                    onChange={(e) => {
                      const next = Number(e.target.value)
                      setOutputVolume(next)
                      localStorage.setItem(OUTPUT_VOL_KEY, String(next))
                      window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT))
                    }}
                  />
                </div>
              </div>
            </div>

            <div className="voice-settings-block">
              <div className="voice-settings-block__title">{t('Input tuning')}</div>
              <div className="voice-settings-block__desc">{t('Choose how your microphone turns on, then tune it for clearer voice pickup.')}</div>
              <div className="voice-settings-grid">
                <div className="user-setting-row user-setting-row--span-two">
                  <div>
                    <div className="user-setting-title">{t('Activation mode')}</div>
                    <div className="user-setting-desc">{t('Choose between automatic voice pickup and manual push-to-talk.')}</div>
                  </div>
                  <select
                    className="user-select"
                    value={voiceMode}
                    aria-label={t('Activation mode')}
                    onChange={(e) => {
                      const next = e.target.value === 'push_to_talk' ? 'push_to_talk' : 'voice_activity'
                      setVoiceMode(next)
                      localStorage.setItem(VOICE_MODE_KEY, next)
                      markVoiceProfileCustom()
                      window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT))
                    }}
                  >
                    <option value="voice_activity">{t('Voice Activity')}</option>
                    <option value="push_to_talk">{t('Push to Talk')}</option>
                  </select>
                </div>
                {voiceMode === 'push_to_talk' && (
                  <div className="user-setting-row user-setting-row--span-two">
                    <div>
                      <div className="user-setting-title">{t('Push-to-talk key')}</div>
                      <div className="user-setting-desc">
                        {t('Current key:')}{' '}{formatPushToTalkKey(pttKey)}. {isTauri()
                          ? t('Also works in other apps while you are in a voice channel.')
                          : t('Works while this Voxpery tab is focused.')}
                      </div>
                      {pttShortcutError && (
                        <div className="pw-hint pw-hint-warn">{pttShortcutError && t(pttShortcutError)}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      className={`user-toggle ${capturingPtt ? 'active' : ''}`}
                      onClick={() => {
                        setPttShortcutError(null)
                        setCapturingPtt((v) => !v)
                      }}
                    >
                      {capturingPtt ? t('Press key...') : t('Rebind')}
                    </button>
                  </div>
                )}
                <div className="user-setting-row user-setting-row-full user-setting-row--span-two">
                  <SensitivityBar
                    threshold={speakingThreshold}
                    preset={speakingPreset}
                    previewAvatarUrl={user?.avatar_url ?? null}
                    previewFallback={user ? getInitial(user.username) : '?'}
                    onThresholdChange={(v) => {
                      setSpeakingThreshold(v)
                      localStorage.setItem(SPEAKING_THRESHOLD_KEY, String(v))
                      markVoiceProfileCustom()
                      window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT))
                    }}
                    onPresetChange={(preset) => {
                      setSpeakingPreset(preset)
                      localStorage.setItem(SPEAKING_PRESET_KEY, preset)
                      markVoiceProfileCustom()
                      if (preset !== 'custom') {
                        const threshold = thresholdByPreset(preset)
                        setSpeakingThreshold(threshold)
                        localStorage.setItem(SPEAKING_THRESHOLD_KEY, String(threshold))
                      }
                      window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT))
                    }}
                  />
                </div>
                <div className="user-setting-row user-setting-row--span-two">
                  <div>
                    <div className="user-setting-title">{t('Noise suppression')}</div>
                    <div className="user-setting-desc">
                      {t('Removes background noise (keyboard, fan, etc.) from your mic signal in real time.')}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`user-toggle ${noiseSuppressionEnabled ? 'active' : ''}`}
                    aria-label={t('Noise suppression')}
                    aria-pressed={noiseSuppressionEnabled}
                    onClick={() => {
                      const next = !noiseSuppressionEnabled
                      setNoiseSuppressionEnabled(next)
                      localStorage.setItem(NOISE_SUPPRESSION_KEY, next ? '1' : '0')
                      markVoiceProfileCustom()
                      window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT))
                    }}
                  >
                    {noiseSuppressionEnabled ? t('On') : t('Off')}
                  </button>
                </div>
                <div className="user-setting-row user-setting-row--span-two">
                  <div>
                    <div className="user-setting-title">{t('Echo cancellation')}</div>
                    <div className="user-setting-desc">
                      {t('Keeps others from hearing themselves through your speakers. With headphones, turn it off if your voice is cut while others talk.')}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`user-toggle ${echoCancellationEnabled ? 'active' : ''}`}
                    aria-label={t('Echo cancellation')}
                    aria-pressed={echoCancellationEnabled}
                    onClick={() => {
                      const next = !echoCancellationEnabled
                      setEchoCancellationEnabled(next)
                      localStorage.setItem(ECHO_CANCELLATION_KEY, next ? '1' : '0')
                      window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT))
                    }}
                  >
                    {echoCancellationEnabled ? t('On') : t('Off')}
                  </button>
                </div>
                <div className="user-setting-row user-setting-row--span-two">
                  <div>
                    <div className="user-setting-title">{t('Toggle microphone mute')}</div>
                    <div className="user-setting-desc">
                      {capturingGlobalMuteShortcut
                        ? t('Press a key. Press Escape to cancel.')
                        : `${formatGlobalMuteShortcut(globalMuteShortcut)}. ${
                          isTauri()
                            ? t('Also works in other apps while you are in a voice channel.')
                            : t('Works while this Voxpery tab is focused.')
                        }`}
                    </div>
                    {globalMuteShortcutError && (
                      <div className="pw-hint pw-hint-warn">{globalMuteShortcutError && t(globalMuteShortcutError)}</div>
                    )}
                    {desktopInputStatus && !desktopInputStatus.systemWide && (
                      <div className="pw-hint">
                        {desktopInputStatus.needsPermission
                          ? t('To use these keys in other apps, allow Voxpery under System Settings > Privacy & Security > Input Monitoring, then restart Voxpery.')
                          : t('On this system, Voxpery sees these keys only while its window is focused.')}
                      </div>
                    )}
                  </div>
                  <div className="user-setting-actions">
                    <button
                      type="button"
                      className={`user-toggle account-action-btn ${capturingGlobalMuteShortcut ? 'active' : ''}`}
                      onClick={() => {
                        setGlobalMuteShortcutError(null)
                        setCapturingGlobalMuteShortcut((current) => !current)
                      }}
                    >
                      {capturingGlobalMuteShortcut ? t('Press keys…') : globalMuteShortcut ? t('Rebind') : t('Set shortcut')}
                    </button>
                    {globalMuteShortcut && (
                      <button
                        type="button"
                        className="user-toggle account-action-btn"
                        onClick={() => saveGlobalMuteShortcut(null)}
                      >
                        {t('Clear')}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </section>
          )}
          {activeSettingsSection === 'desktop' && isTauri() && (
          <section className="user-settings-section">
            <h3 className="user-settings-section-title">{t('Desktop')}</h3>
            {isTauri() && (
              <>
                {desktopAutostartSupported && (
                <div className="user-setting-row">
                  <div>
                    <div className="user-setting-title">{t('Launch on startup')}</div>
                    <div className="user-setting-desc">{t('Open Voxpery automatically when {{system}} starts.', { system: desktopStartupTargetLabel })}</div>
                  </div>
                  <button
                    type="button"
                    className={`user-toggle account-action-btn ${desktopAutostartEnabled ? 'active' : ''}`}
                    aria-label={t('Launch on startup')}
                    aria-pressed={desktopAutostartEnabled}
                    onClick={() => void toggleDesktopAutostart()}
                    disabled={desktopAutostartLoading}
                  >
                    {desktopAutostartLoading ? t('Saving…') : desktopAutostartEnabled ? t('On') : t('Off')}
                  </button>
                </div>
                )}
                <div className="user-setting-row">
                  <div>
                    <div className="user-setting-title">{t('Keep running in tray on close')}</div>
                    <div className="user-setting-desc">{t('When disabled, closing the window fully exits the app and avoids installer file locks.')}</div>
                  </div>
                  <button
                    type="button"
                    className={`user-toggle account-action-btn ${minimizeToTrayOnCloseEnabled ? 'active' : ''}`}
                    aria-label={t('Keep running in tray on close')}
                    aria-pressed={minimizeToTrayOnCloseEnabled}
                    onClick={() => void toggleMinimizeToTrayOnClose()}
                    disabled={minimizeToTrayLoading}
                  >
                    {minimizeToTrayLoading ? t('Saving…') : minimizeToTrayOnCloseEnabled ? t('On') : t('Off')}
                  </button>
                </div>
                <div className="user-setting-row">
                  <div>
                    <div className="user-setting-title">{t('App updates')}</div>
                    <div className="user-setting-desc">
                      {desktopAppVersion ? t('Installed version: {{desktopAppVersion}}. ', { desktopAppVersion }) : ''}
                      {updateChecked
                        ? updateInfo?.available
                          ? updateReady
                            ? t('Restart to use Voxpery {{version}}, or it is installed when you quit.', { version: updateInfo.version })
                            : t('Voxpery {{version}} is available to install.', { version: updateInfo.version })
                          : updatesManagedExternally
                            ? updateInfo?.available === false && updateInfo.managedBy === 'pacman'
                              ? t('This package updates with your system, for example with yay -Syu; your account and settings are kept.')
                              : t('This Flatpak updates when you install the newer .flatpak file from the Voxpery releases page; your account and settings are kept.')
                          : updateInfo?.error
                            ? t('Could not check for new desktop releases right now.')
                          : t('Your desktop app is on the latest version.')
                        : t('Check for new desktop releases and install them without reinstalling.')}
                    </div>
                  </div>
                  <div className="user-setting-actions">
                    {updatesManagedExternally && (
                      <button
                        type="button"
                        className="user-toggle account-action-btn"
                        onClick={() => void openExternalUrl(VOXPERY_RELEASES_URL)}
                      >
                        {t('Releases')}
                      </button>
                    )}
                    {!updatesManagedExternally && (
                      <button
                        type="button"
                        className="user-toggle account-action-btn"
                        onClick={() => void refreshUpdateStatus(true)}
                        disabled={updateChecking || updateInstalling}
                      >
                        {updateChecking ? t('Checking…') : t('Check now')}
                      </button>
                    )}
                    {updateInfo?.available && (
                      <button
                        type="button"
                        className="user-toggle account-action-btn"
                        onClick={() => void installDesktopUpdate()}
                        disabled={updateChecking || updateInstalling}
                      >
                        {updateInstalling ? updateInstallLabel : updateReady ? t('Restart to update') : t('Install {{version}}', { version: updateInfo.version })}
                      </button>
                    )}
                  </div>
                </div>
                <div className="user-setting-row user-setting-row--stacked">
                  <div>
                    <div className="user-setting-title">{t('Server')}</div>
                    <div className="user-setting-desc">
                      {t('Voxpery connects to voxpery.com. You can connect to a self-hosted Voxpery server instead; your account and sign-in there are separate.')}
                    </div>
                    <CustomServerPanel variant="settings" />
                  </div>
                </div>
              </>
            )}
          </section>
          )}
          {activeSettingsSection === 'profile' && (
          <section className="user-settings-section user-settings-section--profile">
            <h3 className="user-settings-section-title">{avatarDraft ? (draftIsBanner ? t('Edit banner') : t('Edit profile photo')) : t('Profile')}</h3>
            {avatarDraft && <div className="profile-avatar-selection-feedback" aria-live="polite">
              {avatarSelectionError && <p role="alert">{avatarSelectionError && t(avatarSelectionError)}</p>}
            </div>}
            <input ref={avatarInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" hidden
              onChange={(event) => {
                onPickProfileImage(pickingRef.current, event.currentTarget.files)
                event.currentTarget.value = ''
              }} />
            {avatarDraft && <ProfileAvatarEditor key={avatarDraft.key} file={avatarDraft.file} keepGif
              shape={draftIsBanner ? 'banner' : 'circle'}
              onChooseAnother={() => pickImage(avatarDraft.kind)}
              saveRef={avatarSaveRef}
              onCancel={() => { setAvatarDraft(null); setAvatarSelectionError(null) }}
              onSave={async (dataUrl) => {
                const saved = await updateProfileImage(avatarDraft.kind, dataUrl)
                if (saved) { setAvatarDraft(null); setAvatarSelectionError(null) }
                return saved
              }} />}
            {!avatarDraft && <>
            <div className={`user-profile-preview-card${user?.banner_url ? ' has-banner' : ''}`}>
              {user?.banner_url && (
                <div className="user-profile-preview-banner">
                  <AvatarImage url={user.banner_url} playing />
                  <div className="user-profile-preview-banner-actions" role="group" aria-label={t('Banner')}>
                    <button type="button" className="user-toggle" onClick={() => pickImage('banner')}>
                      {t('Change banner')}
                    </button>
                    <button type="button" className="user-toggle" onClick={() => void updateProfileImage('banner', null)}>
                      {t('Remove banner')}
                    </button>
                  </div>
                </div>
              )}
              <div className="user-profile-preview-header">
                <div className={`user-profile-preview-avatar avatar-status-${(user?.status ?? 'online') as StatusValue}`} aria-hidden>
                  {user?.avatar_url ? (
                    <AvatarImage url={user.avatar_url} playing className="user-avatar-image" />
                  ) : (
                    user ? getInitial(user.username) : '?'
                  )}
                </div>
                {photoActionsBesidePhoto && photoActions}
                <div className="user-profile-preview-meta">
                  <div className="user-profile-preview-name">{user?.username ?? t('Unknown user')}</div>
                  <div className="profile-status-actions" role="group" aria-label={t('Set status')}>
                    {(['online', 'dnd', 'invisible'] as const).map((status) => {
                      const isActive = (user?.status === 'offline' && status === 'invisible') || user?.status === status
                      return (
                        <button
                          key={status}
                          type="button"
                          className={`profile-status-btn profile-status-btn-${status} ${isActive ? 'is-active' : ''}`}
                          onClick={() => updateMyStatus(status)}
                          disabled={statusSaving}
                          aria-label={t('Set status to {{statusLabel}}', { statusLabel: statusLabel(status) })}
                          aria-pressed={isActive}
                        >
                          <span className={`profile-status-btn-dot ${status}`} aria-hidden />
                          {statusLabel(status)}
                        </button>
                      )
                    })}
                  </div>
                </div>
                {!photoActionsBesidePhoto && photoActions}
              </div>
              {/* The status menu of the bottom bar is not on phones. */}
              {isMobileViewport && statusMessageRow}
              {drawingsOpen && <AvatarDrawingPicker id="profile-avatar-drawings" onSave={(dataUrl) => updateProfileImage('avatar', dataUrl)} />}
              {/* Below the buttons and drawings, so it moves neither while they are used. */}
              <div className="profile-image-undo" role="status">
                {profileImageUndo && <>
                  <span>{profileImageUndo.kind === 'banner'
                    ? (profileImageUndo.removed ? t('Banner removed.') : t('Banner changed.'))
                    : (profileImageUndo.removed ? t('Profile photo removed.') : t('Profile photo changed.'))}</span>
                  <button type="button" className="user-toggle" onClick={() => void updateProfileImage(profileImageUndo.kind, profileImageUndo.previous, false)}>
                    {t('Undo')}
                  </button>
                </>}
              </div>
              <div className="user-profile-fields">
                <div className="user-profile-field">
                  <label className="user-profile-field-label" htmlFor="profile-about-me">{t('About me')}</label>
                  <textarea
                    id="profile-about-me"
                    className="user-profile-textarea"
                    value={aboutMe}
                    onChange={(event) => setAboutMe(event.target.value.slice(0, 190))}
                    maxLength={190}
                    rows={3}
                    placeholder={t('Tell people a little about yourself')}
                  />
                  <div className="user-profile-field-footer">
                    <span className="user-profile-field-count">{aboutMe.length}/190</span>
                    <button
                      type="button"
                      className="user-toggle user-profile-save-button"
                      onClick={() => void saveProfileDetails()}
                      disabled={profileDetailsSaving || aboutMe === (user?.about_me ?? '')}
                      aria-busy={profileDetailsSaving}
                    >
                      {profileDetailsSaving ? t('Saving...') : t('Save about me')}
                    </button>
                  </div>
                </div>
              </div>
            </div>
            <div className="user-setting-row">
              <div>
                <div className="user-setting-title">{t('Username')}</div>
                <div className="user-setting-desc">{t('Your display name. Letters, numbers, underscores, and periods.')}</div>
              </div>
              <button
                type="button"
                className="user-toggle account-action-btn"
                onClick={() => {
                  setUsernameEdit(user?.username ?? '')
                  setUsernameError(null)
                  setUsernameAvailable(null)
                  setUsernameChecking(false)
                  setUsernameCheckFailed(false)
                  setShowUsernameModal(true)
                }}
              >
                {t('Change')}
              </button>
            </div>
            <div className="user-setting-row">
              <div>
                <div className="user-setting-title">{t('Email address')}</div>
                <div className="user-setting-desc">
                  <strong>{user?.email ?? t('Unknown email')}</strong>
                  {' · '}
                  {user?.email_verified ? t('Verified') : t('Not verified')}
                </div>
                {!user?.email_verified && !emailVerificationEnabled && (
                  <div className="user-setting-desc">
                    {t('Email verification is not available because this server has not configured email delivery.')}
                  </div>
                )}
              </div>
              <div className="user-setting-actions">
                {!user?.email_verified && emailVerificationEnabled && (
                  <button
                    type="button"
                    className="user-toggle account-action-btn"
                    onClick={resendEmailVerification}
                    disabled={emailVerificationSending}
                    aria-busy={emailVerificationSending}
                  >
                    {emailVerificationSending ? t('Sending...') : t('Verify')}
                  </button>
                )}
                {emailVerificationEnabled && (
                  <button
                    type="button"
                    className="user-toggle account-action-btn"
                    onClick={() => {
                      setEmailEdit(user?.email ?? '')
                      setEmailError(null)
                      setShowEmailModal(true)
                    }}
                  >
                    {t('Change')}
                  </button>
                )}
              </div>
            </div>
            <div className="user-setting-row">
              <div>
                <div className="user-setting-title">{t('Password')}</div>
                <div className="user-setting-desc">
                  {isGoogleOnlyAccount
                    ? t('Add a local password to sign in with email and password.')
                    : t('Update your account password.')}
                </div>
              </div>
              <button
                type="button"
                className="user-toggle account-action-btn"
                onClick={() => void openPasswordModal()}
              >
                {isGoogleOnlyAccount ? t('Set password') : t('Change')}
              </button>
            </div>
            <div className="user-setting-row user-setting-row--account-action">
              <div>
                <div className="user-setting-title">{t('Log out')}</div>
                <div className="user-setting-desc">{t('End this session and return to the login screen.')}</div>
              </div>
              <button
                type="button"
                className="user-toggle account-action-btn account-action-btn--danger"
                onClick={handleLogout}
              >
                <LogOut size={14} style={{ marginRight: 6 }} />
                {t('Log out')}
              </button>
            </div>
            </>}
          </section>
          )}
          {activeSettingsSection === 'privacy' && (
          <section className="user-settings-section">
            <h3 className="user-settings-section-title">{t('Privacy & Data')}</h3>
            <div className="user-setting-row">
              <div>
                <div className="user-setting-title">{t('Data export')}</div>
                <div className="user-setting-desc">
                  {t('Download a re-authenticated ZIP with your account, authored messages, avatar, and uploaded files. This bounded convenience archive is not a complete legal access response.')}
                </div>
              </div>
              <button
                type="button"
                className="user-toggle account-action-btn"
                onClick={() => {
                  setExportPassword('')
                  setExportError(null)
                  setShowExportModal(true)
                }}
                disabled={exportingData}
              >
                <Download size={14} style={{ marginRight: 6 }} />
                {exportingData ? t('Exporting…') : t('Export')}
              </button>
            </div>
            <div className="user-setting-row">
              <div>
                <div className="user-setting-title">{t('Delete account')}</div>
                <div className="user-setting-desc">{t('Permanently delete your account and related data.')}</div>
              </div>
              <button
                type="button"
                className="user-toggle account-action-btn"
                onClick={() => {
                  setDeletePassword('')
                  setDeleteConfirm('')
                  setDeleteError(null)
                  setShowDeleteModal(true)
                }}
              >
                <Trash2 size={14} style={{ marginRight: 6 }} />
                {t('Manage')}
              </button>
            </div>
          </section>
          )}
          </div>
        </div>
        <footer className="user-settings-footer">
          <button
            type="button"
            className="btn btn-primary"
            onClick={requestCloseSettings}
          >
            {t('Done')}
          </button>
        </footer>
        {/* Rendered inside the settings dialog so its focus trap and stacking include the prompt. */}
        {photoLeavePrompt && (
          <div className="settings-photo-leave-overlay" onMouseDown={() => setPhotoLeavePrompt(null)}>
            <ModalSurface
              className="modal confirm-modal"
              name={draftIsBanner ? t('Save your new banner?') : t('Save your new profile photo?')}
              aria-describedby="photo-leave-description"
              onMouseDown={(e) => e.stopPropagation()}
            >
              <h2>{draftIsBanner ? t('Save your new banner?') : t('Save your new profile photo?')}</h2>
              <p id="photo-leave-description">{draftIsBanner
                ? t('You haven\'t saved the banner you\'re editing. Save it before leaving, or discard it.')
                : t('You haven\'t saved the photo you\'re editing. Save it before leaving, or discard it.')}</p>
              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setPhotoLeavePrompt(null)}>{t('Keep editing')}</button>
                <button type="button" className="btn btn-secondary" onClick={() => completePhotoLeave(photoLeavePrompt)}>{t('Discard')}</button>
                <button type="button" className="btn btn-primary" onClick={() => void saveAndCompletePhotoLeave(photoLeavePrompt)}>{draftIsBanner ? t('Save banner') : t('Save photo')}</button>
              </div>
            </ModalSurface>
          </div>
        )}
      </div>
    </div>
  )
}
