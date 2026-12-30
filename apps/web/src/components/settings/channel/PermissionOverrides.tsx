import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, X } from 'lucide-react'
import { serverApi, type ChannelOverride, type ServerRole } from '../../../api'
import type { ChannelPermissionOption } from '../../../channelPermissionOptions'
import { t } from '../../../i18n'
import { useAuthStore } from '../../../stores/auth'
import { SettingsBox, SettingsError, SettingsRow, SettingsSegmented } from '../SettingsParts'
import { useSettingsPage } from '../settingsContext'

type Choice = 'deny' | 'default' | 'allow'
type Bits = Pick<ChannelOverride, 'allow' | 'deny'>

const CHOICES = [
  { value: 'deny', label: t('Deny'), icon: <X size={14} aria-hidden="true" /> },
  { value: 'default', label: t('Role default') },
  { value: 'allow', label: t('Allow'), icon: <Check size={14} aria-hidden="true" /> },
] as const satisfies readonly { value: Choice; label: string; icon?: ReactNode }[]

const choiceOf = ({ allow, deny }: Bits, bit: number): Choice => (allow & bit ? 'allow' : deny & bit ? 'deny' : 'default')
const withChoice = ({ allow, deny }: Bits, bit: number, choice: Choice): Bits => ({
  allow: choice === 'allow' ? allow | bit : allow & ~bit,
  deny: choice === 'deny' ? deny | bit : deny & ~bit,
})
const bitsOf = (overrides: readonly ChannelOverride[] | undefined, roleId: string): Bits => (
  overrides?.find((entry) => entry.role_id === roleId) ?? { allow: 0, deny: 0 }
)

/** Where overrides are read and written: a channel, or a whole category. */
export interface OverrideSource {
  id: string
  list: () => Promise<ChannelOverride[]>
  save: (roleId: string, allow: number, deny: number) => Promise<ChannelOverride>
}

/** What each role may do in one place, compared to what the role says for the whole server. */
export default function PermissionOverrides({ serverId, source, options, compact, scope, categoryOverrides }: {
  serverId: string
  source: OverrideSource
  options: readonly ChannelPermissionOption[]
  compact: boolean
  /** Beside the role's name: which place is being changed. */
  scope?: ReactNode
  /** For a channel, what its category says where the channel itself says nothing. */
  categoryOverrides?: readonly ChannelOverride[]
}) {
  const token = useAuthStore((state) => state.token)
  const [roles, setRoles] = useState<ServerRole[] | null>(null)
  const [loaded, setLoaded] = useState<{ id: string; overrides: ChannelOverride[] } | null>(null)
  const [roleId, setRoleId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Quick choices are saved one after another, so the last one always wins.
  const queue = useRef(Promise.resolve())
  const { id: sourceId, list, save } = source

  const fail = (cause: unknown, fallback: string) => setError(cause instanceof Error ? cause.message : fallback)
  const reload = useCallback(async () => {
    const overrides = await list()
    setLoaded({ id: sourceId, overrides })
  }, [list, sourceId])
  useEffect(() => {
    let current = true
    serverApi.listRoles(serverId, token, { includeSystem: true })
      .then((next) => {
        if (!current) return
        setRoles(next)
        // A wide window has room for the first role beside the list; a phone shows the list alone.
        if (!compact) setRoleId((chosen) => chosen ?? next[0]?.id ?? null)
      })
      .catch((cause) => { if (current) fail(cause, t('Failed to load roles.')) })
    return () => { current = false }
  }, [compact, serverId, token])
  useEffect(() => {
    reload().catch((cause) => fail(cause, t('Failed to load permissions.')))
  }, [reload])

  const overrides = loaded?.id === sourceId ? loaded.overrides : undefined
  const role = roles?.find((item) => item.id === roleId)
  useSettingsPage(compact && role ? role.name : null, () => setRoleId(null))

  const choose = (bit: number, choice: Choice) => {
    if (!role || !overrides) return
    const bits = withChoice(bitsOf(overrides, role.id), bit, choice)
    setError(null)
    setLoaded({ id: sourceId, overrides: [...overrides.filter((entry) => entry.role_id !== role.id), { role_id: role.id, ...bits }] })
    queue.current = queue.current.then(async () => {
      try {
        await save(role.id, bits.allow, bits.deny)
      } catch (cause) {
        fail(cause, t('Could not save the permission.'))
        await reload().catch(() => {})
      }
    })
  }

  const shown = options.reduce((bits, option) => bits | option.bit, 0)
  const changesOf = (id: string) => {
    const { allow, deny } = bitsOf(overrides, id)
    return options.filter((option) => (allow | deny) & shown & option.bit).length
  }
  return (
    <>
      <SettingsError>{error && t(error)}</SettingsError>
      <div className={`server-roles ${role ? 'has-open-role' : ''}`}>
        <div className="settings-box server-roles__list" role="group" aria-label={t('Roles')}>
          {!roles && !error && <p className="settings-empty">{t('Loading roles…')}</p>}
          {roles?.map((item) => {
            const changes = changesOf(item.id)
            return (
              <button key={item.id} type="button" className="server-role is-plain" aria-current={item.id === roleId ? 'true' : undefined} onClick={() => setRoleId(item.id)}>
                <span className="server-role__dot" style={{ backgroundColor: item.color ?? undefined }} aria-hidden="true" />
                <span className="server-role__name">{item.name}</span>
                {changes > 0 && <span className="server-role__count">{changes === 1 ? t('{{count}} change', { count: changes }) : t('{{count}} changes', { count: changes })}</span>}
              </button>
            )
          })}
        </div>
        {role && (
          <SettingsBox title={compact ? undefined : role.name} action={scope} className="server-roles__editor permission-box">
            {overrides ? options.map(({ bit, label, hint }) => {
              const choice = choiceOf(bitsOf(overrides, role.id), bit)
              const category = choice === 'default' && categoryOverrides ? choiceOf(bitsOf(categoryOverrides, role.id), bit) : 'default'
              return (
                <SettingsRow
                  key={bit}
                  title={label}
                  description={category === 'default' ? hint : (
                    <>{hint} <strong>{category === 'allow' ? t('The category allows it.') : t('The category denies it.')}</strong></>
                  )}
                  wrapControl
                >
                  <span className={`permission-choice is-${choice}`}>
                    <SettingsSegmented label={label} value={choice} options={CHOICES} onChange={(next) => choose(bit, next)} />
                  </span>
                </SettingsRow>
              )
            }) : !error && <p className="settings-empty">{t('Loading permissions…')}</p>}
          </SettingsBox>
        )}
      </div>
    </>
  )
}
