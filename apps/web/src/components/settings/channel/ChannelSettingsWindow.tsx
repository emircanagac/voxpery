import { useEffect, useMemo, useState, type RefObject } from 'react'
import { AlertTriangle, Hash, Settings, Shield, Trash2, Volume2 } from 'lucide-react'
import { channelApi, type Channel, type ChannelOverride } from '../../../api'
import { channelPermissionOptions } from '../../../channelPermissionOptions'
import { t } from '../../../i18n'
import { tRich } from '../../../i18nRich'
import {
  CATEGORY_NAME_MAX, CHANNEL_DESCRIPTION_MAX, CHANNEL_NAME_MAX,
  validateCategoryNameInput, validateChannelDescriptionInput, validateChannelNameInput,
} from '../../../pages/appLayoutModel'
import { useAuthStore } from '../../../stores/auth'
import AutoGrowTextarea from '../../AutoGrowTextarea'
import ConfirmDialog from '../../ConfirmDialog'
import SettingsDialog from '../SettingsDialog'
import { SettingsBox, SettingsButton, SettingsError, SettingsRow, SettingsSegmented } from '../SettingsParts'
import type { SettingsSectionInfo } from '../SettingsWindow'
import { useUnsavedChanges } from '../settingsContext'
import { categorySource } from './categorySource'
import PermissionOverrides, { type OverrideSource } from './PermissionOverrides'

export type ChannelSection = 'overview' | 'permissions' | 'danger'
export type ChannelSettingsTarget = { channel: Channel; section: ChannelSection }

export default function ChannelSettingsWindow({ channel, initialSection, canManagePermissions, compact, returnFocusRef, onClose, onUpdated, onDeleted }: {
  channel: Channel
  initialSection: ChannelSection
  /** Only the owner sets what roles may do; channel managers get the other sections. */
  canManagePermissions: boolean
  compact: boolean
  returnFocusRef: RefObject<HTMLElement | null>
  onClose: () => void
  onUpdated: (channel: Channel) => void
  onDeleted: (channelId: string) => void
}) {
  const [section, setSection] = useState<ChannelSection | null>(initialSection)
  const sections: SettingsSectionInfo<ChannelSection>[] = [
    { id: 'overview', label: t('Overview'), description: t('Name, category and description of this channel.'), icon: <Settings size={18} /> },
    ...(canManagePermissions
      ? [{ id: 'permissions' as const, label: t('Permissions'), description: t('What each role can do in this channel.'), icon: <Shield size={18} /> }]
      : []),
    { id: 'danger', label: t('Danger Zone'), description: t('Delete this channel and everything in it.'), icon: <AlertTriangle size={18} />, danger: true },
  ]
  const Icon = channel.channel_type === 'voice' ? Volume2 : Hash
  return (
    <SettingsDialog
      label={t('Channel settings')}
      sectionsLabel={t('Settings sections')}
      identity={{ name: channel.name, subtitle: t('Channel settings'), picture: <span className="settings-window__server"><Icon size={18} aria-hidden="true" /></span> }}
      sections={sections}
      active={section}
      compact={compact}
      returnFocusRef={returnFocusRef}
      onSelect={setSection}
      onClose={onClose}
    >
      {section === 'overview' && <ChannelOverview key={`${channel.name}\n${channel.category}\n${channel.description}`} channel={channel} onUpdated={onUpdated} />}
      {section === 'permissions' && canManagePermissions && <ChannelPermissions channel={channel} compact={compact} />}
      {section === 'danger' && <DeleteChannel channel={channel} onDeleted={() => { onDeleted(channel.id); onClose() }} />}
    </SettingsDialog>
  )
}

function ChannelOverview({ channel, onUpdated }: { channel: Channel; onUpdated: (channel: Channel) => void }) {
  const token = useAuthStore((state) => state.token)
  const [name, setName] = useState(channel.name)
  const [category, setCategory] = useState(channel.category ?? '')
  const [description, setDescription] = useState(channel.description ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const changed = name.trim() !== channel.name || category.trim() !== (channel.category ?? '').trim() || description.trim() !== (channel.description ?? '').trim()
  useUnsavedChanges(changed)

  const save = async () => {
    const problem = validateChannelNameInput(name) ?? (category.trim() ? validateCategoryNameInput(category) : null) ?? validateChannelDescriptionInput(description)
    setError(problem)
    if (problem) return
    setSaving(true)
    try {
      onUpdated(await channelApi.rename(channel.id, name.trim(), token, category.trim() || undefined, description.trim() || undefined))
    } catch (cause) {
      setError(cause instanceof Error ? t(cause.message) : t('Failed to rename channel.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <SettingsBox className="server-profile-form channel-overview">
      <div className="settings-field">
        <div className="settings-field__head"><label htmlFor="channel-name">{t('Channel Name')}</label><span id="channel-name-count">{Array.from(name).length}/{CHANNEL_NAME_MAX}</span></div>
        <input id="channel-name" className="settings-input" value={name} maxLength={CHANNEL_NAME_MAX} aria-describedby="channel-name-count" onChange={(event) => setName(event.target.value)} />
      </div>
      <div className="settings-field">
        <div className="settings-field__head"><label htmlFor="channel-category">{t('Category')}</label><span id="channel-category-count">{Array.from(category).length}/{CATEGORY_NAME_MAX}</span></div>
        <input id="channel-category" className="settings-input" value={category} maxLength={CATEGORY_NAME_MAX} aria-describedby="channel-category-count" placeholder={t('e.g. Squad 1')} onChange={(event) => setCategory(event.target.value)} />
      </div>
      <div className="settings-field">
        <div className="settings-field__head"><label htmlFor="channel-description">{t('Description')}</label></div>
        <AutoGrowTextarea
          id="channel-description"
          className="settings-input"
          value={description}
          maxLength={CHANNEL_DESCRIPTION_MAX}
          rows={2}
          placeholder={t('What is this channel for?')}
          onChange={(event) => setDescription(event.target.value)}
        />
      </div>
      <SettingsError>{error}</SettingsError>
      <SettingsButton tone="primary" disabled={!changed || !name.trim() || saving} aria-busy={saving} onClick={() => void save()}>
        {saving ? t('Saving...') : t('Save changes')}
      </SettingsButton>
    </SettingsBox>
  )
}

function ChannelPermissions({ channel, compact }: { channel: Channel; compact: boolean }) {
  const token = useAuthStore((state) => state.token)
  const category = channel.category?.trim() ?? ''
  const [scope, setScope] = useState<'channel' | 'category'>('channel')
  const [categoryOverrides, setCategoryOverrides] = useState<ChannelOverride[]>([])

  const ofChannel = useMemo<OverrideSource>(() => ({
    id: channel.id,
    list: () => channelApi.getOverrides(channel.id, token),
    save: (roleId, allow, deny) => channelApi.updateOverride(channel.id, roleId, allow, deny, token),
  }), [channel.id, token])
  const ofCategory = useMemo(() => categorySource(channel.server_id, category, token), [category, channel.server_id, token])
  useEffect(() => {
    if (scope === 'category' || !category) return
    let current = true
    // Without it the rows only lack the note about the category.
    ofCategory.list().then((next) => { if (current) setCategoryOverrides(next) }).catch(() => {})
    return () => { current = false }
  }, [category, ofCategory, scope])

  return (
    <PermissionOverrides
      serverId={channel.server_id}
      source={scope === 'channel' ? ofChannel : ofCategory}
      options={channelPermissionOptions(channel.channel_type, scope)}
      compact={compact}
      categoryOverrides={scope === 'channel' && category ? categoryOverrides : undefined}
      scope={category && (
        <SettingsSegmented
          label={t('Change the permissions of')}
          value={scope}
          options={[{ value: 'channel', label: t('This channel') }, { value: 'category', label: t('Category: {{name}}', { name: category }) }]}
          onChange={setScope}
        />
      )}
    />
  )
}

function DeleteChannel({ channel, onDeleted }: { channel: Channel; onDeleted: () => void }) {
  const token = useAuthStore((state) => state.token)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const remove = async () => {
    setAsking(false)
    try {
      await channelApi.delete(channel.id, token)
      onDeleted()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Failed to delete channel.'))
    }
  }
  return (
    <>
      <SettingsError>{error && t(error)}</SettingsError>
      <SettingsBox>
        <SettingsRow danger icon={<Trash2 size={18} />} title={t('Delete channel')} description={t('Deleting this channel permanently removes its message history and cannot be undone.')}>
          <SettingsButton tone="danger" onClick={() => setAsking(true)}>{t('Delete channel')}</SettingsButton>
        </SettingsRow>
      </SettingsBox>
      {asking && (
        <ConfirmDialog title={t('Delete channel')} confirmLabel={t('Delete')} onCancel={() => setAsking(false)} onConfirm={() => void remove()}>
          <p>{tRich('Are you sure you want to permanently delete {{name}}?', { name: <strong>#{channel.name}</strong> })}</p>
        </ConfirmDialog>
      )}
    </>
  )
}
