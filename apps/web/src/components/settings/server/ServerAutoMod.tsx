import { useEffect, useState, type ReactNode } from 'react'
import { AtSign, Link2, MessageSquareOff, Plus, Ticket, type LucideIcon } from 'lucide-react'
import { serverApi, type AutoModRule, type AutoModTriggerType, type Channel, type ServerRole } from '../../../api'
import { autoModRuleMatches } from '../../../autoModRules'
import { t } from '../../../i18n'
import { tRich } from '../../../i18nRich'
import { useAuthStore } from '../../../stores/auth'
import { channelLabel } from '../../../voiceChat'
import ConfirmDialog from '../../ConfirmDialog'
import { SettingsBox, SettingsButton, SettingsError, SettingsRow, SettingsSwitch } from '../SettingsParts'

const MIN_WORD = 2
const MENTION_LIMITS = { min: 2, max: 50 }

const FILTERS: { type: AutoModTriggerType; label: string; hint: string; icon: LucideIcon }[] = [
  { type: 'blocked_keyword', label: t('Blocked words'), hint: t('Stop messages with a word you choose.'), icon: MessageSquareOff },
  { type: 'invite_filter', label: t('Invite links'), hint: t('Stop invites to other servers.'), icon: Ticket },
  { type: 'link_filter', label: t('Links'), hint: t('Stop all web links.'), icon: Link2 },
  { type: 'mention_spam', label: t('Mention spam'), hint: t('Stop mass mentions.'), icon: AtSign },
]
const filterOf = (type: AutoModTriggerType) => FILTERS.find((filter) => filter.type === type)!

/** `id` is null for a filter that is being added. */
interface FilterDraft {
  id: string | null
  type: AutoModTriggerType
  name: string
  word: string
  /** As typed, so the field can be emptied and written again. */
  mentions: string
  roles: string[]
  channels: string[]
}

const newDraft = (type: AutoModTriggerType): FilterDraft => ({ id: null, type, name: filterOf(type).label, word: '', mentions: '5', roles: [], channels: [] })
const draftOf = (rule: AutoModRule): FilterDraft => ({
  id: rule.id, type: rule.trigger_type, name: rule.name, word: rule.pattern ?? '', mentions: String(rule.mention_limit ?? 5),
  roles: rule.exempt_role_ids, channels: rule.exempt_channel_ids,
})
const same = (a: FilterDraft, b: FilterDraft) => JSON.stringify(a) === JSON.stringify(b)
const wordFits = (draft: FilterDraft) => draft.type !== 'blocked_keyword' || draft.word.trim().length >= MIN_WORD
const mentionsFit = (draft: FilterDraft) => {
  if (draft.type !== 'mention_spam') return true
  const mentions = Number(draft.mentions)
  return Number.isInteger(mentions) && mentions >= MENTION_LIMITS.min && mentions <= MENTION_LIMITS.max
}
const isComplete = (draft: FilterDraft) => !!draft.name.trim() && wordFits(draft) && mentionsFit(draft)

function sentence(rule: AutoModRule, roles: ServerRole[], channels: Channel[]) {
  const what = rule.trigger_type === 'blocked_keyword' ? t('Blocks messages with “{{word}}”', { word: rule.pattern ?? '' })
    : rule.trigger_type === 'invite_filter' ? t('Blocks messages with invite links')
      : rule.trigger_type === 'link_filter' ? t('Blocks messages with links')
        : t('Blocks messages with {{count}} or more mentions', { count: rule.mention_limit ?? 5 })
  const places = channels.filter((channel) => rule.exempt_channel_ids.includes(channel.id)).map(channelLabel)
  const people = roles.filter((role) => rule.exempt_role_ids.includes(role.id)).map((role) => role.name)
  return [
    what,
    places.length > 0 && t('everywhere except {{places}}', { places: places.join(', ') }),
    people.length > 0 && t('not for {{roles}}', { roles: people.join(', ') }),
  ].filter(Boolean).join(' · ')
}

export default function ServerAutoMod({ serverId, onEditingChange }: { serverId: string; onEditingChange: (editing: boolean) => void }) {
  const token = useAuthStore((state) => state.token)
  const [rules, setRules] = useState<AutoModRule[] | null>(null)
  const [roles, setRoles] = useState<ServerRole[]>([])
  const [channels, setChannels] = useState<Channel[]>([])
  const [draft, setDraft] = useState<FilterDraft | null>(null)
  const [deleting, setDeleting] = useState<AutoModRule | null>(null)
  const [busy, setBusy] = useState(false)
  /** Shown where the failed action was: in the open form, under the filter, or above the list. */
  const [error, setError] = useState<{ text: string; at: 'form' | 'list' | string } | null>(null)

  useEffect(() => {
    let current = true
    Promise.all([
      serverApi.listAutoModRules(serverId, token),
      serverApi.channels(serverId, token).catch(() => []),
      // Only the owner may list roles; the others keep the exemptions as they are. Everyone is
      // left out: a filter that spares everyone stops nobody, so the server does not exempt it.
      serverApi.listRoles(serverId, token).catch(() => []),
    ]).then(([nextRules, nextChannels, nextRoles]) => {
      if (!current) return
      setRules(nextRules)
      setChannels(nextChannels)
      setRoles(nextRoles)
    }).catch((cause) => {
      if (current) setError({ text: cause instanceof Error ? cause.message : t('Failed to load AutoMod rules.'), at: 'list' })
    })
    return () => { current = false }
  }, [serverId, token])

  const edited = rules?.find((rule) => rule.id === draft?.id)
  const changed = !!draft && !same(draft, edited ? draftOf(edited) : newDraft(draft.type))
  useEffect(() => {
    onEditingChange(changed)
    return () => onEditingChange(false)
  }, [changed, onEditingChange])

  const run = async (at: string, action: () => Promise<void>, fallback: string) => {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (cause) {
      setError({ text: cause instanceof Error ? cause.message : fallback, at })
    } finally {
      setBusy(false)
    }
  }
  const replace = (rule: AutoModRule) => setRules((current) => current?.map((item) => item.id === rule.id ? rule : item) ?? null)
  const errorAt = (at: string) => error?.at === at && t(error.text)
  const edit = (next: FilterDraft | null) => {
    setError(null)
    setDraft(next)
  }
  const save = () => run('form', async () => {
    if (!draft) return
    const body = {
      name: draft.name.trim(),
      trigger_type: draft.type,
      pattern: draft.type === 'blocked_keyword' ? draft.word.trim() : null,
      mention_limit: draft.type === 'mention_spam' ? Number(draft.mentions) : null,
      exempt_role_ids: draft.roles,
      exempt_channel_ids: draft.channels,
    }
    if (draft.id) replace(await serverApi.updateAutoModRule(serverId, draft.id, body, token))
    else {
      const rule = await serverApi.createAutoModRule(serverId, { ...body, enabled: true }, token)
      setRules((current) => [...(current ?? []), rule])
    }
    setDraft(null)
  }, draft?.id ? t('Failed to update AutoMod rule.') : t('Failed to create AutoMod rule.'))

  const form = draft && (
    <FilterForm
      draft={draft}
      roles={roles}
      channels={channels}
      busy={busy}
      canSave={(!draft.id || changed) && isComplete(draft)}
      error={errorAt('form')}
      onChange={edit}
      onCancel={() => edit(null)}
      onSave={() => void save()}
      onDelete={edited && (() => setDeleting(edited))}
    />
  )

  return (
    <>
      <SettingsError>{errorAt('list')}</SettingsError>
      {!rules && !error && <p className="settings-empty">{t('Loading AutoMod rules...')}</p>}
      {rules && rules.length > 0 && (
        <SettingsBox title={t('Your filters')}>
          {rules.map((rule) => {
            const Icon = filterOf(rule.trigger_type)?.icon ?? MessageSquareOff
            if (draft?.id === rule.id) return <div key={rule.id} className="settings-row-form">{form}</div>
            return (
              <SettingsRow
                key={rule.id}
                icon={<Icon size={17} />}
                title={rule.name}
                description={sentence(rule, roles, channels)}
                below={errorAt(rule.id) && <SettingsError>{errorAt(rule.id)}</SettingsError>}
              >
                <SettingsButton tone="outline" disabled={changed} aria-label={t('Edit {{name}}', { name: rule.name })} onClick={() => edit(draftOf(rule))}>{t('Edit')}</SettingsButton>
                <SettingsSwitch
                  label={rule.name}
                  checked={rule.enabled}
                  disabled={busy}
                  onChange={(enabled) => void run(rule.id, async () => replace(await serverApi.updateAutoModRule(serverId, rule.id, { enabled }, token)), t('Failed to update AutoMod rule.'))}
                />
              </SettingsRow>
            )
          })}
        </SettingsBox>
      )}
      {rules && (draft && !draft.id
        ? <SettingsBox title={t('New filter: {{kind}}', { kind: filterOf(draft.type).label })}>{form}</SettingsBox>
        : (
          <section className="filter-kinds" aria-label={t('Add a filter')}>
            <h3>{t('Add a filter')}</h3>
            <div>
              {FILTERS.map(({ type, label, hint, icon: Icon }) => (
                <button key={type} type="button" className="filter-kind" disabled={changed} onClick={() => edit(newDraft(type))}>
                  <span className="settings-row__icon" aria-hidden="true"><Icon size={17} /></span>
                  <strong>{label}</strong>
                  <small>{hint}</small>
                  <span className="filter-kind__add"><Plus size={14} aria-hidden="true" />{t('Add')}</span>
                </button>
              ))}
            </div>
          </section>
        ))}
      {rules && rules.length > 0 && <TryFilters rules={rules} />}
      {deleting && (
        <ConfirmDialog
          title={t('Delete filter')}
          confirmLabel={t('Delete filter')}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            setDeleting(null)
            void run('form', async () => {
              await serverApi.deleteAutoModRule(serverId, deleting.id, token)
              setRules((current) => current?.filter((item) => item.id !== deleting.id) ?? null)
              setDraft(null)
            }, t('Failed to delete AutoMod rule.'))
          }}
        >
          <p>{tRich('Delete {{name}}? Messages will no longer be checked against this rule. This cannot be undone.', { name: <strong>{deleting.name}</strong> })}</p>
        </ConfirmDialog>
      )}
    </>
  )
}

function FilterForm({ draft, roles, channels, busy, canSave, error, onChange, onCancel, onSave, onDelete }: {
  draft: FilterDraft
  roles: ServerRole[]
  channels: Channel[]
  busy: boolean
  canSave: boolean
  error: ReactNode
  onChange: (draft: FilterDraft) => void
  onCancel: () => void
  onSave: () => void
  onDelete?: () => void
}) {
  const edit = (change: Partial<FilterDraft>) => onChange({ ...draft, ...change })
  // A new form starts without a word, which is not a mistake yet.
  const wordWrong = !wordFits(draft) && (draft.word !== '' || draft.id !== null)
  const mentionsWrong = !mentionsFit(draft)
  const nameWrong = !draft.name.trim()
  const toggled = (list: string[], id: string) => list.includes(id) ? list.filter((item) => item !== id) : [...list, id]
  return (
    <div className="filter-form">
      {draft.type === 'blocked_keyword' && (
        <div className="settings-field">
          <div className="settings-field__head"><label htmlFor="filter-word">{t('Word')}</label></div>
          <input
            id="filter-word"
            className="settings-input"
            value={draft.word}
            maxLength={128}
            autoFocus
            aria-invalid={wordWrong}
            aria-describedby="filter-word-hint"
            onChange={(event) => edit({ word: event.target.value })}
          />
          <p id="filter-word-hint" className={wordWrong ? 'settings-error' : 'settings-hint'}>{t('At least {{count}} characters.', { count: MIN_WORD })}</p>
        </div>
      )}
      {draft.type === 'mention_spam' && (
        <div className="settings-field">
          <div className="settings-field__head"><label htmlFor="filter-mentions">{t('Block from this many mentions')}</label></div>
          <input
            id="filter-mentions"
            className="settings-input"
            type="number"
            {...MENTION_LIMITS}
            value={draft.mentions}
            aria-invalid={mentionsWrong}
            aria-describedby="filter-mentions-hint"
            onChange={(event) => edit({ mentions: event.target.value })}
          />
          <p id="filter-mentions-hint" className={mentionsWrong ? 'settings-error' : 'settings-hint'}>{t('A number from {{min}} to {{max}}.', MENTION_LIMITS)}</p>
        </div>
      )}
      <div className="settings-field">
        <div className="settings-field__head"><label htmlFor="filter-name">{t('Filter name')}</label></div>
        <input
          id="filter-name"
          className="settings-input"
          value={draft.name}
          maxLength={80}
          aria-invalid={nameWrong}
          aria-describedby={nameWrong ? 'filter-name-hint' : undefined}
          onChange={(event) => edit({ name: event.target.value })}
        />
        {nameWrong && <p id="filter-name-hint" className="settings-error">{t('Give the filter a name.')}</p>}
      </div>
      <Exemptions label={t('Not in these channels')} items={channels.map((channel) => ({ id: channel.id, name: channelLabel(channel) }))} chosen={draft.channels} onToggle={(id) => edit({ channels: toggled(draft.channels, id) })} />
      <Exemptions label={t('Not for these roles')} items={roles} chosen={draft.roles} onToggle={(id) => edit({ roles: toggled(draft.roles, id) })} />
      <SettingsError>{error}</SettingsError>
      <div className="filter-form__buttons">
        {onDelete && <SettingsButton tone="danger" disabled={busy} onClick={onDelete}>{t('Delete filter')}</SettingsButton>}
        <SettingsButton tone="outline" disabled={busy} onClick={onCancel}>{t('Cancel')}</SettingsButton>
        <SettingsButton tone="primary" disabled={!canSave || busy} aria-busy={busy} onClick={onSave}>{draft.id ? t('Save filter') : t('Add filter')}</SettingsButton>
      </div>
    </div>
  )
}

function Exemptions({ label, items, chosen, onToggle }: {
  label: string
  items: { id: string; name: string }[]
  chosen: string[]
  onToggle: (id: string) => void
}) {
  if (items.length === 0) return null
  return (
    <div className="settings-field">
      <div className="settings-field__head"><span>{label}</span></div>
      <div className="settings-chips" role="group" aria-label={label}>
        {items.map(({ id, name }) => (
          <button key={id} type="button" className="settings-chip" aria-pressed={chosen.includes(id)} onClick={() => onToggle(id)}><span>{name}</span></button>
        ))}
      </div>
    </div>
  )
}

/** Runs a text through the filters that are on, in the server's order: the first match blocks. */
function TryFilters({ rules }: { rules: AutoModRule[] }) {
  const [text, setText] = useState('')
  const [tried, setTried] = useState<string | null>(null)
  const active = rules.filter((rule) => rule.enabled)
  const hit = tried === null ? null : active.find((rule) => autoModRuleMatches(rule, tried))
  return (
    <SettingsBox title={t('Try it')}>
      <form className="settings-input-row try-filters" onSubmit={(event) => {
        event.preventDefault()
        if (text.trim()) setTried(text)
      }}>
        <input
          className="settings-input"
          value={text}
          aria-label={t('Try it')}
          placeholder={t('Type a message to see which filter stops it')}
          onChange={(event) => { setText(event.target.value); setTried(null) }}
        />
        <SettingsButton type="submit" disabled={!text.trim()}>{t('Test')}</SettingsButton>
      </form>
      <p className={`try-filters__result ${hit ? 'is-blocked' : ''}`} role="status">
        {tried !== null && (hit
          ? tRich('{{name}} stops this message.', { name: <strong>{hit.name}</strong> })
          : active.length === 0 ? t('No filter is on, so this message is sent.') : t('No filter stops this message.'))}
      </p>
    </SettingsBox>
  )
}
