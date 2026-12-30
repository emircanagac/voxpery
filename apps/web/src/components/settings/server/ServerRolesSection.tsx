import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { ArrowDown, ArrowUp, Ban, GripVertical, Pipette, Plus, Users } from 'lucide-react'
import { serverApi, type MemberInfo, type ServerRole } from '../../../api'
import { t } from '../../../i18n'
import { hasVisibleText } from '../../../messageLength'
import {
  PERM_BAN_MEMBERS, PERM_DEAFEN_MEMBERS, PERM_KICK_MEMBERS, PERM_MANAGE_CHANNELS, PERM_MANAGE_MESSAGES,
  PERM_MANAGE_PINS, PERM_MANAGE_SERVER, PERM_MOVE_MEMBERS, PERM_MUTE_MEMBERS, PERM_VIEW_AUDIT_LOG,
} from '../../../pages/appLayoutModel'
import { isFullAdmin, toggleRolePermission, type RoleGrants } from '../../../rolePermissions'
import { useAuthStore } from '../../../stores/auth'
import { useToastStore } from '../../../stores/toast'
import ConfirmDialog from '../../ConfirmDialog'
import { SettingsActions, SettingsBox, SettingsButton, SettingsError, SettingsPhoto, SettingsRow, SettingsSwitch } from '../SettingsParts'
import { useSettingsPage, useUnsavedChanges } from '../settingsContext'

const ROLE_NAME_MAX = 64

const COLORS = [
  { label: t('Green'), color: '#5bcf9f' },
  { label: t('Blue'), color: '#6ea8fe' },
  { label: t('Purple'), color: '#9a7cf4' },
  { label: t('Pink'), color: '#d6559f' },
  { label: t('Orange'), color: '#f0ae58' },
  { label: t('Red'), color: '#e25d5d' },
]

/**
 * Two columns of boxes, as they stand beside each other. "Manage roles" is not offered: only the
 * owner manages roles. A role that already has it keeps it.
 */
const PERMISSION_COLUMNS = [[
  {
    title: t('Server'),
    permissions: [
      { bit: PERM_MANAGE_SERVER, label: t('Full admin'), hint: t('Everything below.') },
      { bit: PERM_MANAGE_CHANNELS, label: t('Manage channels'), hint: t('Create, edit, delete.') },
      { bit: PERM_VIEW_AUDIT_LOG, label: t('View audit log'), hint: t('Who changed what.') },
    ],
  },
  {
    title: t('Messages'),
    permissions: [
      { bit: PERM_MANAGE_MESSAGES, label: t('Manage messages'), hint: t('Delete others\' messages, time members out.') },
      { bit: PERM_MANAGE_PINS, label: t('Manage pins'), hint: t('Pin and unpin.') },
    ],
  },
], [
  {
    title: t('Voice'),
    permissions: [
      { bit: PERM_MUTE_MEMBERS, label: t('Mute members'), hint: t('For everyone in voice.') },
      { bit: PERM_DEAFEN_MEMBERS, label: t('Deafen members'), hint: t('They hear nobody in voice.') },
      { bit: PERM_MOVE_MEMBERS, label: t('Move members'), hint: t('Between voice channels.') },
    ],
  },
  {
    title: t('Moderation'),
    permissions: [
      { bit: PERM_KICK_MEMBERS, label: t('Kick members'), hint: t('They can join again.') },
      { bit: PERM_BAN_MEMBERS, label: t('Ban members'), hint: t('They cannot come back.') },
    ],
  },
]]

interface RoleDraft extends RoleGrants {
  /** `null` while the role is new. */
  id: string | null
  name: string
  color: string | null
}

const draftOf = (role: ServerRole): RoleDraft => ({ id: role.id, name: role.name, color: role.color, permissions: role.permissions })
const NEW_ROLE: RoleDraft = { id: null, name: '', color: null, permissions: 0 }
const errorText = (cause: unknown, fallback: string) => cause instanceof Error ? t(cause.message) : fallback

export default function ServerRolesSection({ serverId, members, compact }: { serverId: string; members: MemberInfo[]; compact: boolean }) {
  const token = useAuthStore((state) => state.token)
  const [roles, setRoles] = useState<ServerRole[] | null>(null)
  const [draft, setDraft] = useState<RoleDraft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const dragging = useRef<string | null>(null)

  const saved = roles?.find((role) => role.id === draft?.id)
  const changed = !!draft && (saved
    ? draft.name.trim() !== saved.name || draft.color !== saved.color || draft.permissions !== saved.permissions
    : draft.name.trim() !== '' || draft.color !== null || draft.permissions !== 0)
  const leave = useUnsavedChanges(changed)

  const load = useCallback(async () => {
    const next = await serverApi.listRoles(serverId, token)
    setRoles(next)
    return next
  }, [serverId, token])
  useEffect(() => {
    // A wide window has room for the first role beside the list; a phone shows the list alone.
    load()
      .then((next) => { if (!compact && next[0]) setDraft((current) => current ?? draftOf(next[0])) })
      .catch((cause) => setError(errorText(cause, t('Failed to load roles.'))))
  }, [compact, load])

  const open = (next: RoleDraft | null) => leave(() => {
    setError(null)
    setDraft(next)
  })
  useSettingsPage(compact && draft ? (saved?.name ?? t('New role')) : null, () => open(null))
  const edit = (change: Partial<RoleDraft>) => {
    setError(null)
    setDraft((current) => current && { ...current, ...change })
  }

  const save = async () => {
    if (!draft) return
    setSaving(true)
    setError(null)
    const name = draft.name.trim()
    try {
      if (saved) {
        await serverApi.updateRole(serverId, saved.id, { name, permissions: draft.permissions, color: draft.color }, token)
        const role = { ...saved, name, permissions: draft.permissions, color: draft.color }
        setRoles((current) => current?.map((item) => item.id === role.id ? role : item) ?? null)
        setDraft(draftOf(role))
      } else {
        const role = await serverApi.createRole(serverId, name, draft.permissions, token, draft.color)
        setRoles((current) => [...(current ?? []).filter((item) => item.id !== role.id), role])
        setDraft(draftOf(role))
      }
    } catch (cause) {
      setError(errorText(cause, t('Failed to save role.')))
      setSaving(false)
      return
    }
    try {
      await load()
    } catch {
      useToastStore.getState().pushToast({
        level: 'error',
        title: t('Role refresh failed'),
        message: t('The role change was saved, but the role list could not be refreshed yet.'),
      })
    }
    setSaving(false)
  }

  const remove = async () => {
    setDeleting(false)
    if (!saved) return
    setError(null)
    try {
      await serverApi.deleteRole(serverId, saved.id, token)
      const next = await load()
      setDraft(!compact && next[0] ? draftOf(next[0]) : null)
    } catch (cause) {
      setError(errorText(cause, t('Failed to delete role.')))
    }
  }

  const move = async (id: string, to: number) => {
    const from = roles?.findIndex((role) => role.id === id) ?? -1
    if (!roles || from < 0 || to < 0 || to >= roles.length || from === to) return
    const next = [...roles]
    next.splice(to, 0, ...next.splice(from, 1))
    setRoles(next)
    try {
      await serverApi.reorderRoles(serverId, next.map((role) => role.id), token)
    } catch (cause) {
      setRoles(roles)
      setError(errorText(cause, t('Failed to reorder roles.')))
    }
  }
  const onRoleKeyDown = (event: KeyboardEvent, id: string, index: number) => {
    const step = event.altKey ? { ArrowUp: -1, ArrowDown: 1 }[event.key] : undefined
    if (!step) return
    event.preventDefault()
    void move(id, index + step)
  }

  return (
    <div className={`server-roles ${draft ? 'has-open-role' : ''}`}>
      {draft && (
        <SettingsActions>
          {saved && <SettingsButton tone="danger" onClick={() => setDeleting(true)}>{t('Delete role')}</SettingsButton>}
          {(changed || !saved) && (
            <SettingsButton tone="outline" onClick={() => { setError(null); setDraft(saved ? draftOf(saved) : null) }}>{t('Cancel')}</SettingsButton>
          )}
          <SettingsButton tone="primary" disabled={!changed || !hasVisibleText(draft.name) || saving} aria-busy={saving} onClick={() => void save()}>
            {saved ? t('Save role') : t('Create role')}
          </SettingsButton>
        </SettingsActions>
      )}
      <div className="settings-box server-roles__list" role="group" aria-label={t('Roles')}>
        {!roles && !error && <p className="settings-empty">{t('Loading roles…')}</p>}
        {roles?.map((role, index) => {
          const count = members.filter((member) => member.roles?.includes(role.name)).length
          const row = (
            <button
              key={role.id}
              type="button"
              className="server-role"
              draggable
              aria-current={draft?.id === role.id ? 'true' : undefined}
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              title={t('Drag to change the order')}
              onDragStart={() => { dragging.current = role.id }}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault()
                if (dragging.current) void move(dragging.current, index)
                dragging.current = null
              }}
              onKeyDown={(event) => onRoleKeyDown(event, role.id, index)}
              onClick={() => { if (draft?.id !== role.id) open(draftOf(role)) }}
            >
              <GripVertical size={14} className="server-role__grip" aria-hidden="true" />
              <span className="server-role__dot" style={{ backgroundColor: role.color ?? undefined }} aria-hidden="true" />
              <span className="server-role__name">{role.name}</span>
              <span className="server-role__count" role="img" aria-label={count === 1 ? t('{{count}} member', { count }) : t('{{count}} members', { count })}>
                <Users size={13} aria-hidden="true" />
                {count}
              </span>
            </button>
          )
          // Dragging needs a mouse, so phones get buttons for the order.
          return compact ? (
            <div key={role.id} className="server-role-row">
              {row}
              <button type="button" aria-label={t('Move {{name}} up', { name: role.name })} disabled={index === 0} onClick={() => void move(role.id, index - 1)}>
                <ArrowUp size={18} aria-hidden="true" />
              </button>
              <button type="button" aria-label={t('Move {{name}} down', { name: role.name })} disabled={index === roles.length - 1} onClick={() => void move(role.id, index + 1)}>
                <ArrowDown size={18} aria-hidden="true" />
              </button>
            </div>
          ) : row
        })}
        {roles?.length === 0 && <p className="settings-empty">{t('No roles yet. Create one to get started.')}</p>}
        {roles && (
          <button type="button" className="server-role is-new" aria-current={draft && !draft.id ? 'true' : undefined} onClick={() => open(NEW_ROLE)}>
            <Plus size={16} aria-hidden="true" />
            {t('New role')}
          </button>
        )}
      </div>
      <div className="server-roles__editor">
        <SettingsError>{error}</SettingsError>
        {draft
          ? (
            <>
              <RoleEditor draft={draft} holders={saved ? members.filter((member) => member.roles?.includes(saved.name)) : []} isNew={!saved} onChange={edit} />
            </>
          )
          : roles && !compact && <p className="settings-empty">{t('Choose or create a role')}</p>}
      </div>
      {deleting && (
        <ConfirmDialog title={t('Delete role')} confirmLabel={t('Delete role')} onCancel={() => setDeleting(false)} onConfirm={() => void remove()}>
          {t('Are you sure you want to delete this role? This cannot be undone.')}
        </ConfirmDialog>
      )}
    </div>
  )
}

function holdersText(names: string[]) {
  if (names.length === 0) return t('Nobody has this role yet')
  if (names.length === 1) return t('{{name}} has this role', { name: names[0] })
  if (names.length === 2) return t('{{first}} and {{second}} have this role', { first: names[0], second: names[1] })
  const others = names.length - 2
  return others === 1
    ? t('{{first}}, {{second}} and {{count}} other have this role', { first: names[0], second: names[1], count: others })
    : t('{{first}}, {{second}} and {{count}} others have this role', { first: names[0], second: names[1], count: others })
}

function RoleEditor({ draft, holders, isNew, onChange }: {
  draft: RoleDraft
  holders: MemberInfo[]
  isNew: boolean
  onChange: (change: Partial<RoleDraft>) => void
}) {
  const admin = isFullAdmin(draft.permissions)
  const isPreset = COLORS.some(({ color }) => color === draft.color)
  return (
    <>
      <SettingsBox className="server-role-identity">
        <div className="server-role-identity__fields">
          <div className="settings-field">
            <div className="settings-field__head"><label htmlFor="role-name">{t('Role name')}</label><span id="role-name-count">{Array.from(draft.name).length}/{ROLE_NAME_MAX}</span></div>
            <input
              id="role-name"
              className="settings-input"
              value={draft.name}
              maxLength={ROLE_NAME_MAX}
              aria-describedby="role-name-count"
              autoFocus={isNew}
              onChange={(event) => onChange({ name: event.target.value })}
            />
          </div>
          <div className="settings-field">
            <div className="settings-field__head"><span id="role-color">{t('Color')}</span></div>
            <div className="theme-accent-swatches" role="group" aria-labelledby="role-color">
              <button type="button" className="theme-accent-swatch is-none" aria-label={t('No color')} title={t('No color')} aria-pressed={!draft.color} onClick={() => onChange({ color: null })}>
                <Ban size={15} aria-hidden="true" />
              </button>
              {COLORS.map(({ label, color }) => (
                <button
                  key={color}
                  type="button"
                  className="theme-accent-swatch"
                  style={{ '--accent-swatch-color': color } as CSSProperties}
                  aria-label={label}
                  title={label}
                  aria-pressed={draft.color === color}
                  onClick={() => onChange({ color })}
                />
              ))}
              <label
                className={`theme-accent-swatch is-picker ${draft.color && !isPreset ? 'is-custom' : ''}`}
                style={{ '--accent-swatch-color': draft.color ?? undefined } as CSSProperties}
                title={t('Another color')}
              >
                <Pipette size={14} aria-hidden="true" />
                <input type="color" className="sr-only" aria-label={t('Another color')} value={draft.color ?? '#ffffff'} onChange={(event) => onChange({ color: event.target.value })} />
              </label>
            </div>
          </div>
        </div>
        {!isNew && (
          <div className="server-role-holders">
            {holders.slice(0, 3).map((member) => <SettingsPhoto key={member.user_id} name={member.username} url={member.avatar_url} size={24} />)}
            <span>{holdersText(holders.map((member) => member.username))}</span>
          </div>
        )}
      </SettingsBox>
      {admin && <p className="settings-hint">{t('Full admin includes every permission below, so they are all on.')}</p>}
      <div className="settings-columns">
        {PERMISSION_COLUMNS.map((boxes, index) => (
          <div key={index} className="settings-column">
            {boxes.map((box) => (
              <SettingsBox key={box.title} title={box.title}>
                {box.permissions.map(({ bit, label, hint }) => (
                  <SettingsRow key={bit} title={label} description={hint}>
                    <SettingsSwitch
                      label={label}
                      checked={(draft.permissions & bit) !== 0 || admin}
                      disabled={admin && bit !== PERM_MANAGE_SERVER}
                      onChange={(on) => onChange(toggleRolePermission(draft, bit, on))}
                    />
                  </SettingsRow>
                ))}
              </SettingsBox>
            ))}
          </div>
        ))}
      </div>
    </>
  )
}
