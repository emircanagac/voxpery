import { useRef, useState } from 'react'
import { Camera, Trash2, Upload, Users } from 'lucide-react'
import { serverApi } from '../../../api'
import { t } from '../../../i18n'
import { buttonAnchor } from '../../../menuAnchor'
import { SERVER_NAME_MAX } from '../../../pages/appLayoutModel'
import { serverSettingsUpdate } from '../../../pages/serverSettingsDraft'
import { MAX_PROFILE_IMAGE_BYTES, MAX_PROFILE_IMAGE_MB } from '../../../profileImageLimits'
import { useAppStore } from '../../../stores/app'
import { useAuthStore } from '../../../stores/auth'
import { useToastStore } from '../../../stores/toast'
import type { Server } from '../../../types'
import AutoGrowTextarea from '../../AutoGrowTextarea'
import Menu, { MenuItem, type MenuAnchor } from '../../Menu'
import InviteServer from '../../InviteServer'
import ProfileAvatarEditor from '../../ProfileAvatarEditor'
import ServerPicture from '../../ServerPicture'
import { SettingsBox, SettingsButton, SettingsError } from '../SettingsParts'
import { useUnsavedChanges } from '../settingsContext'
import ServerInviteBox from './ServerInviteBox'

type Props = { server: Server; memberCount: number; isOwner: boolean; canReset: boolean; startAtInvites?: boolean }

export default function ServerOverviewSection(props: Props) {
  // A change made elsewhere starts the form again from what is saved now.
  const { server, isOwner, canReset, startAtInvites } = props
  return (
    <>
      {isOwner
        ? <ServerProfileForm key={`${server.name}\n${server.description ?? ''}`} {...props} />
        : (
          <SettingsBox className="server-profile-card">
            <ServerPicture server={server} className="server-profile-icon" />
            <div className="settings-row__copy">
              <strong className="server-profile-card__name">{server.name}</strong>
              <p>{server.description?.trim() || t('No description yet.')}</p>
              <MemberCount count={props.memberCount} />
            </div>
          </SettingsBox>
        )}
      <ServerInviteBox server={server} canReset={canReset} startAtLimited={startAtInvites} />
    </>
  )
}

function MemberCount({ count }: { count: number }) {
  return (
    <span className="settings-pill">
      <Users size={14} aria-hidden="true" />
      {count === 1 ? t('{{count}} member', { count }) : t('{{count}} members', { count })}
    </span>
  )
}

function ServerProfileForm({ server, memberCount }: Props) {
  const token = useAuthStore((state) => state.token)
  const pushToast = useToastStore((state) => state.pushToast)
  const [name, setName] = useState(server.name)
  const [description, setDescription] = useState(server.description ?? '')
  /** `undefined`: untouched; `null`: removed when saved. */
  const [icon, setIcon] = useState<null | undefined>(undefined)
  const [editor, setEditor] = useState<{ file: File; key: number } | null>(null)
  const [menu, setMenu] = useState<MenuAnchor | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const changes = serverSettingsUpdate({ name, description, icon }, server)
  const changed = Object.keys(changes).length > 0
  useUnsavedChanges(changed || !!editor || name.trim() !== server.name)

  const iconUrl = icon === null ? null : server.icon_url
  const refresh = async () => useAppStore.getState().setServers(await serverApi.list(token))

  const pick = (file: File | undefined) => {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setError(t('Only image files are supported for server icon uploads.'))
    } else if (file.size > MAX_PROFILE_IMAGE_BYTES) {
      setError(t('Server icon must be {{maxMb}} MB or smaller.', { maxMb: MAX_PROFILE_IMAGE_MB }))
    } else {
      setError(null)
      setEditor((current) => ({ file, key: (current?.key ?? 0) + 1 }))
    }
  }
  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      await serverApi.update(server.id, changes, token)
      await refresh()
      setIcon(undefined)
      pushToast({ level: 'info', title: t('Server settings saved'), message: t('Changes to {{name}} are saved.', { name: name.trim() || server.name }) })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Failed to update server settings.'))
    } finally {
      setSaving(false)
    }
  }
  const saveIcon = async (dataUrl: string) => {
    await serverApi.update(server.id, { icon_url: dataUrl }, token)
    setEditor(null)
    setIcon(undefined)
    // The icon is saved; the realtime server update refreshes the list as well.
    await refresh().catch(() => {})
    return true
  }
  const fileInput = (
    <input ref={input} type="file" accept="image/*" hidden onChange={(event) => {
      pick(event.currentTarget.files?.[0])
      event.currentTarget.value = ''
    }} />
  )

  if (editor) {
    return (
      <SettingsBox title={t('Server icon')} className="settings-profile__editor">
        {fileInput}
        <SettingsError>{error}</SettingsError>
        <ProfileAvatarEditor
          key={editor.key}
          file={editor.file}
          shape="rounded-square"
          onChooseAnother={() => input.current?.click()}
          onCancel={() => setEditor(null)}
          onSave={saveIcon}
        />
      </SettingsBox>
    )
  }

  return (
    <div className="server-overview">
      <SettingsBox title={t('Server profile')} className="server-profile-form">
        {fileInput}
        <SettingsError>{error && t(error)}</SettingsError>
        <div className="server-profile-form__top">
          <div className="server-profile-form__icon">
            <ServerPicture server={{ ...server, icon_url: iconUrl ?? undefined }} className="server-profile-icon" />
            <button
              type="button"
              className="settings-camera-button"
              aria-label={t('Change server icon')}
              title={t('Change server icon')}
              aria-haspopup={iconUrl ? 'menu' : undefined}
              aria-expanded={iconUrl ? !!menu : undefined}
              onClick={(event) => {
                if (!iconUrl) {
                  input.current?.click()
                  return
                }
                const anchor = buttonAnchor(event)
                setMenu((open) => open ? null : anchor)
              }}
            >
              <Camera size={15} aria-hidden="true" />
            </button>
          </div>
          <div className="settings-field">
            <div className="settings-field__head">
              <label htmlFor="server-name">{t('Server name')}</label>
              <span id="server-name-count">{Array.from(name).length}/{SERVER_NAME_MAX}</span>
            </div>
            <input
              id="server-name"
              className="settings-input"
              value={name}
              maxLength={SERVER_NAME_MAX}
              aria-describedby="server-name-count"
              onChange={(event) => setName(event.target.value)}
            />
          </div>
        </div>
        <div className="settings-field">
          <div className="settings-field__head"><label htmlFor="server-description">{t('Description')}</label></div>
          <AutoGrowTextarea
            id="server-description"
            className="settings-input"
            rows={2}
            value={description}
            maxLength={500}
            placeholder={t('What\'s this server about?')}
            // One line, as on the invite page.
            onChange={(event) => setDescription(event.target.value.replace(/\s*\n\s*/g, ' '))}
          />
        </div>
        <SettingsButton tone="primary" disabled={!changed || saving} aria-busy={saving} onClick={() => void save()}>
          {saving ? t('Saving...') : t('Save changes')}
        </SettingsButton>
        {menu && (
          <Menu anchor={menu} label={t('Server icon')} onClose={() => setMenu(null)}>
            <MenuItem icon={<Upload size={16} />} onSelect={() => input.current?.click()}>{t('Upload image')}</MenuItem>
            <MenuItem icon={<Trash2 size={16} />} danger onSelect={() => setIcon(null)}>{t('Remove image')}</MenuItem>
          </Menu>
        )}
      </SettingsBox>
      <SettingsBox title={t('Preview on the invite page')} className="server-invite-preview">
        <InviteServer
          server={{ id: server.id, name: name.trim() || server.name, icon_url: iconUrl ?? undefined, description: description.trim(), member_count: memberCount }}
          name={<strong>{name.trim() || server.name}</strong>}
        />
      </SettingsBox>
    </div>
  )
}
