import { useEffect, useState } from 'react'
import { Info, Plus, Shield } from 'lucide-react'
import { serverApi, type ServerRole } from '../api'
import { useReadableTextColor } from '../hooks/useReadableTextColor'
import { t } from '../i18n'
import {
  PERM_BAN_MEMBERS, PERM_DEAFEN_MEMBERS, PERM_KICK_MEMBERS, PERM_MANAGE_CHANNELS, PERM_MANAGE_MESSAGES,
  PERM_MANAGE_PINS, PERM_MOVE_MEMBERS, PERM_MUTE_MEMBERS, PERM_VIEW_AUDIT_LOG,
} from '../pages/appLayoutModel'
import { isFullAdmin } from '../rolePermissions'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import FormDialog, { DialogField, DialogNote } from './FormDialog'
import { MemberCard } from './PersonCard'
import { SettingsBox, SettingsRow, SettingsSwitch } from './settings/SettingsParts'

/** What a role lets its members do, the weightiest first. */
const ABILITIES: readonly [number, string][] = [
  [PERM_KICK_MEMBERS, t('kick members')],
  [PERM_BAN_MEMBERS, t('ban members')],
  [PERM_MANAGE_MESSAGES, t('manage messages')],
  [PERM_MANAGE_CHANNELS, t('manage channels')],
  [PERM_MUTE_MEMBERS, t('mute members')],
  [PERM_DEAFEN_MEMBERS, t('deafen members')],
  [PERM_MOVE_MEMBERS, t('move members')],
  [PERM_MANAGE_PINS, t('manage pins')],
  [PERM_VIEW_AUDIT_LOG, t('view the audit log')],
]

function abilitiesText(permissions: number) {
  if (isFullAdmin(permissions)) return t('Can do everything in this server')
  const names = ABILITIES.filter(([bit]) => permissions & bit).map(([, name]) => name)
  if (names.length === 0) return t('No extra permissions')
  const abilities = names.length === 1 ? names[0]
    : names.length > 3 ? t('{{list}} and {{count}} more', { list: names.slice(0, 2).join(', '), count: names.length - 2 })
      : t('{{list}} and {{last}}', { list: names.slice(0, -1).join(', '), last: names[names.length - 1] })
  return t('Can {{abilities}}', { abilities })
}

/** The role whose color the name takes, as the server picks it: the highest one that has a color. */
function colorRole(roles: ServerRole[], held: ReadonlySet<string>) {
  return roles.filter((role) => role.color && held.has(role.id)).sort((a, b) => a.position - b.position)[0]
}

/** Gives a member roles and takes them away. */
export default function ManageRolesDialog({ serverId, userId, username, onSaved, onClose }: {
  serverId: string
  userId: string
  username: string
  onSaved: () => Promise<void>
  onClose: () => void
}) {
  const token = useAuthStore((state) => state.token)
  const readableTextColor = useReadableTextColor()
  const [loaded, setLoaded] = useState<{ roles: ServerRole[]; held: ReadonlySet<string> } | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    Promise.all([serverApi.listRoles(serverId, token), serverApi.listMemberRoles(serverId, userId, token)])
      .then(([roles, memberRoles]) => {
        if (!active) return
        const held = new Set(memberRoles)
        setLoaded({ roles, held })
        setSelected(held)
      })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [serverId, token, userId, attempt])

  /** After a refused save: takes roles that were deleted meanwhile off the list and says which. */
  const dropDeletedRoles = async () => {
    const current = await serverApi.listRoles(serverId, token).catch(() => null)
    if (!loaded || !current) return null
    const left = new Set(current.map((role) => role.id))
    const deleted = loaded.roles.filter((role) => !left.has(role.id) && selected.has(role.id))
    if (deleted.length === 0) return null
    const keepLeft = (ids: ReadonlySet<string>) => new Set([...ids].filter((id) => left.has(id)))
    setLoaded({ roles: current, held: keepLeft(loaded.held) })
    setSelected(keepLeft(selected))
    return t('No longer in this server: {{roles}}. Check the other roles and save again.', { roles: deleted.map((role) => role.name).join(', ') })
  }

  const save = async () => {
    setSaving(true)
    setSaveError(null)
    try {
      await serverApi.updateMemberRoles(serverId, userId, [...selected], token)
    } catch (error) {
      setSaveError(await dropDeletedRoles() ?? (error instanceof Error ? t(error.message) : t('Could not save the roles')))
      setSaving(false)
      return
    }
    // Saved; the server tells the list as well when this reload fails.
    await onSaved().catch(() => {})
    onClose()
  }

  const title = t('Manage roles')
  const roles = loaded?.roles
  const colored = roles && colorRole(roles, selected)
  const card = (
    <MemberCard serverId={serverId} userId={userId} username={username}
      nameColor={roles ? readableTextColor(colored?.color) ?? null : undefined} withoutRole />
  )

  if (!roles) {
    return (
      <FormDialog title={title} submitLabel={failed ? t('Try again') : t('Save')} disabled={!failed} error={failed ? t('Could not load the roles.') : null}
        onSubmit={() => { setFailed(false); setAttempt((count) => count + 1) }} onClose={onClose}>
        {card}
        {!failed && <p className="member-roles__loading" role="status">{t('Loading roles…')}</p>}
      </FormDialog>
    )
  }

  if (roles.length === 0) {
    const openRoles = () => {
      const store = useAppStore.getState()
      store.setOpenServerSettingsForServerTab('roles')
      store.setOpenServerSettingsForServerId(serverId)
      onClose()
    }
    return (
      <FormDialog title={title} submitLabel={t('Create role')} submitIcon={<Plus size={16} aria-hidden="true" />} onSubmit={openRoles} onClose={onClose}>
        {card}
        <div className="member-roles__empty">
          <span className="settings-row__icon" aria-hidden="true"><Shield size={18} /></span>
          <strong>{t('No roles in this server yet')}</strong>
          <p>{t('A role gives a member a name color and permissions, such as deleting messages. Create one, then give it to {{username}}.', { username })}</p>
        </div>
      </FormDialog>
    )
  }

  const colorChanges = colored?.id !== colorRole(roles, loaded.held)?.id
  const toggle = (id: string, on: boolean) => {
    const next = new Set(selected)
    if (on) next.add(id)
    else next.delete(id)
    setSelected(next)
    setSaveError(null)
  }

  return (
    <FormDialog title={title} submitLabel={t('Save')} busy={saving} error={saveError} onSubmit={() => void save()} onClose={onClose}>
      {card}
      <DialogField label={t('Roles')} hint={t('{{number}} of {{count}}', { number: roles.filter((role) => selected.has(role.id)).length, count: roles.length })}>
        <SettingsBox className="member-roles">
          {roles.map((role) => (
            <SettingsRow key={role.id} title={<><i style={{ backgroundColor: role.color ?? undefined }} aria-hidden="true" />{role.name}</>} description={abilitiesText(role.permissions)}>
              <SettingsSwitch checked={selected.has(role.id)} label={role.name} disabled={saving} onChange={(on) => toggle(role.id, on)} />
            </SettingsRow>
          ))}
        </SettingsBox>
      </DialogField>
      <div role="status">
        {colorChanges && (
          <DialogNote icon={<Info size={16} aria-hidden="true" />}>
            {colored
              ? t('{{username}}\'s name will show in the color of {{role}}.', { username, role: colored.name })
              : t('{{username}}\'s name will have no role color.', { username })}
          </DialogNote>
        )}
      </div>
    </FormDialog>
  )
}
