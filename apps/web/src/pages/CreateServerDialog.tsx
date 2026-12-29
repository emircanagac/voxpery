import { useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Camera, Trash2, Upload } from 'lucide-react'
import { serverApi, type Server } from '../api'
import FormDialog, { DialogField } from '../components/FormDialog'
import InviteServer from '../components/InviteServer'
import Menu, { MenuItem, type MenuAnchor } from '../components/Menu'
import ModalSurface from '../components/ModalSurface'
import ProfileAvatarEditor from '../components/ProfileAvatarEditor'
import ServerPicture from '../components/ServerPicture'
import { t } from '../i18n'
import { buttonAnchor } from '../menuAnchor'
import { hasVisibleText } from '../messageLength'
import { MAX_PROFILE_IMAGE_BYTES, MAX_PROFILE_IMAGE_MB } from '../profileImageLimits'
import { createSecureId } from '../secureId'
import { useAuthStore } from '../stores/auth'
import { SERVER_NAME_MAX } from './appLayoutModel'

const DESCRIPTION_MAX = 500

export default function CreateServerDialog({ returnFocusRef, onCreated, onClose }: {
  returnFocusRef?: RefObject<HTMLElement | null>
  onCreated: (server: Server) => Promise<void>
  onClose: () => void
}) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [picture, setPicture] = useState<string | null>(null)
  const [editor, setEditor] = useState<{ file: File; key: number } | null>(null)
  const [menu, setMenu] = useState<MenuAnchor | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  /** The same request sent again after a lost answer creates no second server. */
  const requestId = useRef<string | null>(null)
  const change = () => { requestId.current = null }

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

  const submit = async () => {
    setBusy(true)
    setError(null)
    requestId.current ??= createSecureId()
    try {
      await onCreated(await serverApi.create({
        name,
        description: description.trim() || undefined,
        icon_url: picture ?? undefined,
        client_request_id: requestId.current,
      }, useAuthStore.getState().token))
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Failed to create server.'))
      setBusy(false)
    }
  }

  const fileInput = (
    <input ref={input} type="file" accept="image/*" hidden onChange={(event) => {
      pick(event.currentTarget.files?.[0])
      event.currentTarget.value = ''
    }} />
  )

  if (editor) {
    return createPortal(
      <div className="modal-overlay">
        <ModalSurface name={t('Server picture')} className="modal form-dialog create-server-picture" returnFocusRef={returnFocusRef} onEscape={() => setEditor(null)}>
          <header className="form-dialog__header"><h2>{t('Server picture')}</h2></header>
          <div className="form-dialog__body">
            {fileInput}
            {error && <p className="form-dialog__error" role="alert">{error}</p>}
            <ProfileAvatarEditor
              key={editor.key}
              file={editor.file}
              shape="rounded-square"
              onChooseAnother={() => input.current?.click()}
              onCancel={() => setEditor(null)}
              onSave={async (dataUrl) => {
                setPicture(dataUrl)
                change()
                setEditor(null)
                return true
              }}
            />
          </div>
        </ModalSurface>
      </div>,
      document.body,
    )
  }

  const visibleName = hasVisibleText(name)
  const shown = { id: '', name: visibleName ? name.trim() : t('My Awesome Server'), icon_url: picture ?? undefined }
  return (
    <FormDialog
      title={t('Create your server')}
      subtitle={t('You can change all of this later.')}
      submitLabel={busy ? t('Creating...') : t('Create server')}
      className="create-server"
      width={600}
      disabled={!visibleName}
      busy={busy}
      error={error && t(error)}
      returnFocusRef={returnFocusRef}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <div className="create-server__columns">
        <div className="create-server__fields">
          {fileInput}
          <div className="create-server__picture">
            <div className="server-profile-form__icon">
              <ServerPicture server={shown} className="server-profile-icon" />
              <button
                type="button"
                className="settings-camera-button"
                aria-label={t('Choose a server picture')}
                title={t('Choose a server picture')}
                aria-haspopup={picture ? 'menu' : undefined}
                aria-expanded={picture ? !!menu : undefined}
                disabled={busy}
                onClick={(event) => {
                  if (!picture) {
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
            <div>
              <strong>{t('Server picture')}</strong>
              <p>{t('Optional. Without one, the first letters are used.')}</p>
            </div>
          </div>
          <DialogField label={t('Server name')} htmlFor="create-server-name" hint={<span id="create-server-name-count">{Array.from(name).length}/{SERVER_NAME_MAX}</span>}>
            <input
              id="create-server-name"
              type="text"
              value={name}
              maxLength={SERVER_NAME_MAX}
              placeholder={t('My Awesome Server')}
              aria-describedby="create-server-name-count"
              autoComplete="off"
              disabled={busy}
              data-first-focus
              onChange={(event) => { setName(event.target.value); change() }}
            />
            {name && !visibleName && <p className="create-server__name-hint" role="status">{t('This name has no visible characters. Write a name people can read.')}</p>}
          </DialogField>
          <DialogField label={t('Description')} htmlFor="create-server-description" hint={t('Optional')}>
            <input
              id="create-server-description"
              type="text"
              value={description}
              maxLength={DESCRIPTION_MAX}
              placeholder={t('What\'s this server about?')}
              autoComplete="off"
              disabled={busy}
              onChange={(event) => { setDescription(event.target.value); change() }}
            />
          </DialogField>
        </div>
        <section className="create-server__preview server-invite-preview" aria-label={t('Friends will see')}>
          <h3>{t('Friends will see')}</h3>
          <InviteServer server={{ ...shown, description: description.trim(), member_count: 1 }} name={<strong>{shown.name}</strong>} />
        </section>
      </div>
      {menu && (
        <Menu anchor={menu} label={t('Server picture')} onClose={() => setMenu(null)}>
          <MenuItem icon={<Upload size={16} />} onSelect={() => input.current?.click()}>{t('Upload image')}</MenuItem>
          <MenuItem icon={<Trash2 size={16} />} danger onSelect={() => { setPicture(null); change() }}>{t('Remove image')}</MenuItem>
        </Menu>
      )}
    </FormDialog>
  )
}
