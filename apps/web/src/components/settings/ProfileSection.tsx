import { useRef, useState } from 'react'
import { AtSign, Camera, ImagePlus, KeyRound, Mail, Smile, Trash2, Upload } from 'lucide-react'
import { t } from '../../i18n'
import { buttonAnchor } from '../../menuAnchor'
import AvatarDrawingPicker from '../AvatarDrawingPicker'
import AvatarImage from '../AvatarImage'
import Menu, { MenuItem, type MenuAnchor } from '../Menu'
import ProfileAvatarEditor from '../ProfileAvatarEditor'
import type { UserSettingsWindowProps } from '../UserSettingsWindow'
import { getInitial, statusLabel, type ProfileImageKind } from '../userSettingsShared'
import { SettingsBox, SettingsButton, SettingsRow, SettingsSegmented } from './SettingsParts'

const STATUSES = ['online', 'dnd', 'invisible'] as const

export default function ProfileSection({
  user, avatarDraft, setAvatarDraft, avatarSelectionError, setAvatarSelectionError, avatarInputRef, avatarSaveRef,
  onPickProfileImage, updateProfileImage, profileImageUndo, updateMyStatus, statusSaving,
  aboutMe, setAboutMe, saveProfileDetails, profileDetailsSaving,
  setUsernameEdit, setUsernameError, setUsernameAvailable, setUsernameChecking, setUsernameCheckFailed, setShowUsernameModal,
  emailVerificationEnabled, resendEmailVerification, emailVerificationSending, setEmailEdit, setEmailError, setShowEmailModal,
  isGoogleOnlyAccount, openPasswordModal,
}: UserSettingsWindowProps) {
  const [drawingsOpen, setDrawingsOpen] = useState(false)
  const [photoMenu, setPhotoMenu] = useState<MenuAnchor | null>(null)
  const pickingRef = useRef<ProfileImageKind>('avatar')
  const pickImage = (kind: ProfileImageKind) => {
    pickingRef.current = kind
    avatarInputRef.current?.click()
  }
  const draftIsBanner = avatarDraft?.kind === 'banner'
  const status = user?.status === 'dnd' ? 'dnd' : user?.status === 'invisible' || user?.status === 'offline' ? 'invisible' : 'online'
  const fileInput = (
    <input ref={avatarInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" hidden
      onChange={(event) => {
        onPickProfileImage(pickingRef.current, event.currentTarget.files)
        event.currentTarget.value = ''
      }} />
  )

  if (avatarDraft) {
    return (
      <div className="settings-profile">
        {fileInput}
        <SettingsBox title={draftIsBanner ? t('Edit banner') : t('Edit profile photo')} className="settings-profile__editor">
          <div className="settings-profile__error" aria-live="polite">
            {avatarSelectionError && <p role="alert">{t(avatarSelectionError)}</p>}
          </div>
          <ProfileAvatarEditor key={avatarDraft.key} file={avatarDraft.file} keepGif
            shape={draftIsBanner ? 'banner' : 'circle'}
            onChooseAnother={() => pickImage(avatarDraft.kind)}
            saveRef={avatarSaveRef}
            onCancel={() => { setAvatarDraft(null); setAvatarSelectionError(null) }}
            onSave={async (dataUrl) => {
              const saved = await updateProfileImage(avatarDraft.kind, dataUrl)
              if (saved) { setAvatarDraft(null); setAvatarSelectionError(null) }
              return saved
            }} />
        </SettingsBox>
      </div>
    )
  }

  return (
    <div className="settings-profile">
      {fileInput}
      <div className="settings-box settings-profile__card">
        <div className={`settings-profile__banner ${user?.banner_url ? '' : 'is-plain'}`}>
          {user?.banner_url && <AvatarImage url={user.banner_url} playing />}
          <div className="settings-profile__banner-actions" role="group" aria-label={t('Banner')}>
            <button type="button" onClick={() => pickImage('banner')}>
              <ImagePlus size={15} aria-hidden="true" />
              {user?.banner_url ? t('Change banner') : t('Add banner')}
            </button>
            {user?.banner_url && (
              <button type="button" onClick={() => void updateProfileImage('banner', null)} aria-label={t('Remove banner')} title={t('Remove banner')}>
                <Trash2 size={15} aria-hidden="true" />
              </button>
            )}
          </div>
          {/* Over the banner, so a notice moves nothing on the card. */}
          <div className="settings-profile__notice" aria-live="polite">
            {avatarSelectionError && <p role="alert">{t(avatarSelectionError)}</p>}
          </div>
          <div className="settings-profile__notice" role="status">
            {profileImageUndo && !avatarSelectionError && <p>
              {profileImageUndo.kind === 'banner'
                ? (profileImageUndo.removed ? t('Banner removed.') : t('Banner changed.'))
                : (profileImageUndo.removed ? t('Profile photo removed.') : t('Profile photo changed.'))}
              <button type="button" onClick={() => void updateProfileImage(profileImageUndo.kind, profileImageUndo.previous, false)}>
                {t('Undo')}
              </button>
            </p>}
          </div>
        </div>
        <div className="settings-profile__identity">
          <div className="settings-profile__photo">
            <div className="settings-profile__avatar" aria-hidden="true">
              {user?.avatar_url
                ? <AvatarImage url={user.avatar_url} playing className="user-avatar-image" />
                : user ? getInitial(user.username) : '?'}
            </div>
            <button
              type="button"
              className="settings-camera-button"
              aria-label={t('Change profile photo')}
              title={t('Change profile photo')}
              aria-haspopup="menu"
              aria-expanded={!!photoMenu}
              onClick={(event) => {
                const anchor = buttonAnchor(event)
                setPhotoMenu((open) => open ? null : anchor)
              }}
            >
              <Camera size={15} aria-hidden="true" />
            </button>
          </div>
          <div className="settings-profile__name" title={user?.username}>{user?.username ?? t('Unknown user')}</div>
          <SettingsSegmented
            label={t('Set status')}
            value={status}
            options={STATUSES.map((value) => ({
              value,
              label: statusLabel(value),
              icon: <span className={`status-dot ${value}`} aria-hidden="true" />,
            }))}
            disabled={statusSaving}
            onChange={(next) => void updateMyStatus(next)}
          />
        </div>
        {photoMenu && (
          <Menu anchor={photoMenu} label={t('Profile photo')} onClose={() => setPhotoMenu(null)}>
            <MenuItem icon={<Upload size={16} />} onSelect={() => pickImage('avatar')}>
              {user?.avatar_url ? t('Change photo') : t('Upload photo')}
            </MenuItem>
            <MenuItem icon={<Smile size={16} />} onSelect={() => setDrawingsOpen((open) => !open)}>
              {drawingsOpen ? t('Hide drawings') : t('Choose a drawing')}
            </MenuItem>
            {user?.avatar_url && (
              <MenuItem icon={<Trash2 size={16} />} danger onSelect={() => void updateProfileImage('avatar', null)}>
                {t('Remove photo')}
              </MenuItem>
            )}
          </Menu>
        )}
        {drawingsOpen && <AvatarDrawingPicker id="profile-avatar-drawings" onSave={(dataUrl) => updateProfileImage('avatar', dataUrl)} />}
        <div className="settings-field">
          <div className="settings-field__head">
            <label htmlFor="profile-about-me">{t('About me')}</label>
            <span>{aboutMe.length}/190</span>
          </div>
          <textarea
            id="profile-about-me"
            className="settings-input"
            value={aboutMe}
            onChange={(event) => setAboutMe(event.target.value.slice(0, 190))}
            maxLength={190}
            rows={2}
            placeholder={t('Tell people a little about yourself')}
          />
          <SettingsButton
            tone="primary"
            onClick={() => void saveProfileDetails()}
            disabled={profileDetailsSaving || aboutMe === (user?.about_me ?? '')}
            aria-busy={profileDetailsSaving}
          >
            {profileDetailsSaving ? t('Saving...') : t('Save about me')}
          </SettingsButton>
        </div>
      </div>

      <SettingsBox title={t('Account')}>
        <SettingsRow icon={<AtSign size={18} />} title={t('Username')} description={user?.username}>
          <SettingsButton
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
          </SettingsButton>
        </SettingsRow>
        <SettingsRow
          icon={<Mail size={18} />}
          title={t('Email address')}
          description={<>
            {user?.email ?? t('Unknown email')}{' · '}{user?.email_verified ? t('Verified') : t('Not verified')}
            {!user?.email_verified && !emailVerificationEnabled && (
              <div>{t('Email verification is not available because this server has not configured email delivery.')}</div>
            )}
          </>}
        >
          {emailVerificationEnabled && <>
            {!user?.email_verified && (
              <SettingsButton tone="outline" onClick={() => void resendEmailVerification()} disabled={emailVerificationSending} aria-busy={emailVerificationSending}>
                {emailVerificationSending ? t('Sending...') : t('Verify')}
              </SettingsButton>
            )}
            <SettingsButton
              onClick={() => {
                setEmailEdit(user?.email ?? '')
                setEmailError(null)
                setShowEmailModal(true)
              }}
            >
              {t('Change')}
            </SettingsButton>
          </>}
        </SettingsRow>
        <SettingsRow
          icon={<KeyRound size={18} />}
          title={t('Password')}
          description={isGoogleOnlyAccount
            ? t('Add a local password to sign in with email and password.')
            : t('Used to sign in with your email or username.')}
        >
          <SettingsButton onClick={() => void openPasswordModal()}>
            {isGoogleOnlyAccount ? t('Set password') : t('Change')}
          </SettingsButton>
        </SettingsRow>
      </SettingsBox>
    </div>
  )
}
