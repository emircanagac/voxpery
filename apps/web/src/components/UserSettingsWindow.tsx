import { t } from '../i18n'
import type { Dispatch, MouseEvent as ReactMouseEvent, RefObject, SetStateAction } from 'react'
import { Info, LogOut, MessageSquare, MessageSquareText, Mic, Monitor, Palette, Shield, User } from 'lucide-react'
import type { StatusValue } from './StatusIcon'
import type { UserPublic } from '../api'
import AvatarImage from './AvatarImage'
import ModalSurface from './ModalSurface'
import ThemeSettings from './ThemeSettings'
import SettingsWindow, { type SettingsSectionInfo } from './settings/SettingsWindow'
import CommunicationSection from './settings/CommunicationSection'
import DesktopSection from './settings/DesktopSection'
import PrivacySection from './settings/PrivacySection'
import ProfileSection from './settings/ProfileSection'
import VoiceSection from './settings/VoiceSection'
import type { SpeakingPreset } from '../webrtc/sensitivityThreshold'
import type { UpdateResult } from '../updater'
import type { ServerNotificationPreference } from '../notificationPreferences'
import type { VoiceDeviceOption } from '../voiceDevices'
import type { DesktopInputListenerStatus } from '../desktopInputListener'
import type { ToastItem } from '../stores/toast'
import { getStoredThemePreference, getThemeOption } from '../theme'
import {
  getInitial,
  statusLabel,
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
  /** `null` is the list of sections, which only phones show. */
  activeSettingsSection: SettingsSection | null
  settingsModalRef: RefObject<HTMLDivElement | null>
  openDeviceMenu: VoiceDeviceMenu | null
  desktopRuntime: boolean
  isMobileViewport: boolean
  changeSettingsSection: (section: SettingsSection | null) => void
  openAboutPage: () => Promise<void>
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
  currentInputDevice: VoiceDeviceOption
  voiceDevicesLoading: boolean
  voiceDevicesNeedAccess: boolean
  toggleDeviceMenu: (menu: VoiceDeviceMenu, event: ReactMouseEvent<HTMLElement>) => void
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
  /** The status message as shown, or `null`. */
  statusMessageText: string | null
  openStatusMessageDialog: () => void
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

function themeName() {
  const { theme, customThemeColor } = getStoredThemePreference()
  if (customThemeColor) return t('Custom')
  return theme === 'voxpery' ? t('Default') : getThemeOption(theme).label
}

/** The user settings window; its state lives in UserBar, which renders it in a portal. */
export default function UserSettingsWindow(props: UserSettingsWindowProps) {
  const {
    requestCloseSettings, activeSettingsSection, changeSettingsSection, settingsModalRef, openDeviceMenu, desktopRuntime,
    isMobileViewport, openAboutPage, handleLogout, user, avatarDraft, statusMessageText, openStatusMessageDialog,
    photoLeavePrompt, setPhotoLeavePrompt, completePhotoLeave, saveAndCompletePhotoLeave,
  } = props
  const section = activeSettingsSection ?? (isMobileViewport ? null : 'profile')
  const draftIsBanner = avatarDraft?.kind === 'banner'
  const status = (user?.status ?? 'online') as StatusValue
  const sections: SettingsSectionInfo<SettingsSection>[] = [
    { id: 'profile', label: t('Profile'), description: t('This is how other people see you.'), icon: <User size={18} /> },
    {
      id: 'appearance', label: t('Appearance'), description: t('Theme, colors, text size and language.'), icon: <Palette size={18} />,
      detail: section === null ? themeName() : undefined,
    },
    { id: 'communication', label: t('Communication'), description: t('Sounds, notifications and who can write to you.'), icon: <MessageSquare size={18} /> },
    { id: 'voice', label: t('Voice & Microphone'), description: t('Pick your devices and check how you sound.'), icon: <Mic size={18} /> },
    { id: 'privacy', label: t('Privacy & Data'), description: t('Download your data or delete your account.'), icon: <Shield size={18} /> },
  ]
  if (desktopRuntime) {
    sections.push({ id: 'desktop', label: t('Desktop'), description: t('Startup, updates and the server this app uses.'), icon: <Monitor size={18} /> })
  }

  return (
    <SettingsWindow
      label={t('Settings')}
      sectionsLabel={t('Settings sections')}
      className="user-settings-modal"
      modalRef={settingsModalRef}
      ownsId={openDeviceMenu ? 'settings-voice-device-menu' : undefined}
      compact={isMobileViewport}
      identity={{
        name: user?.username ?? t('Unknown user'),
        subtitle: t('Settings'),
        picture: (
          <div className={`settings-window__avatar avatar-status-${status}`} aria-hidden="true">
            {user?.avatar_url ? <AvatarImage url={user.avatar_url} className="user-avatar-image" /> : user ? getInitial(user.username) : '?'}
          </div>
        ),
      }}
      sections={sections}
      active={section}
      onSelect={changeSettingsSection}
      onClose={requestCloseSettings}
      phoneCard={{ section: 'profile', subtitle: `${statusLabel(status)} · ${t('Edit profile')}` }}
      phoneRows={[{
        id: 'status-message',
        label: t('Status message'),
        icon: <MessageSquareText size={18} />,
        detail: statusMessageText ?? t('Not set'),
        onSelect: openStatusMessageDialog,
      }]}
      links={[
        { id: 'about', label: t('About Voxpery'), icon: <Info size={18} aria-hidden="true" />, external: true, title: t('Open the Voxpery website'), onSelect: () => void openAboutPage() },
        { id: 'log-out', label: t('Log out'), icon: <LogOut size={18} aria-hidden="true" />, danger: true, onSelect: handleLogout },
      ]}
      prompt={photoLeavePrompt && (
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
    >
      {section === 'profile' && <ProfileSection {...props} />}
      {section === 'appearance' && <ThemeSettings />}
      {section === 'communication' && <CommunicationSection {...props} />}
      {section === 'voice' && <VoiceSection {...props} />}
      {section === 'privacy' && <PrivacySection {...props} />}
      {section === 'desktop' && desktopRuntime && <DesktopSection {...props} />}
    </SettingsWindow>
  )
}
