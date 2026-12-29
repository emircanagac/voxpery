import { useState, type RefObject } from 'react'
import { Check, Hash, Plus, Volume2 } from 'lucide-react'
import { channelApi, type Channel } from '../api'
import ChipGroup from '../components/ChipGroup'
import FormDialog, { DialogField } from '../components/FormDialog'
import { SettingsCards } from '../components/settings/SettingsParts'
import { t } from '../i18n'
import { useAuthStore } from '../stores/auth'
import {
  CATEGORY_NAME_MAX, CHANNEL_DESCRIPTION_MAX, CHANNEL_NAME_MAX,
  validateCategoryNameInput, validateChannelDescriptionInput, validateChannelNameInput,
} from './appLayoutModel'

type ChannelType = 'text' | 'voice'
/** No category has this name: names hold no line breaks. */
const NEW_CATEGORY = '\n'
/** The category every server starts with. */
const FIRST_CATEGORY = 'General'

export default function CreateChannelDialog({ serverId, serverName, categories, category, returnFocusRef, onCreated, onClose }: {
  serverId: string
  serverName: string
  /** In the order of the channel list. */
  categories: string[]
  /** The category whose plus opened the window. */
  category?: string
  returnFocusRef?: RefObject<HTMLElement | null>
  onCreated: (channel: Channel) => Promise<void>
  onClose: () => void
}) {
  const [type, setType] = useState<ChannelType>('text')
  const [name, setName] = useState('')
  const [chosen, setChosen] = useState(category ?? categories[0] ?? NEW_CATEGORY)
  const [newCategory, setNewCategory] = useState(categories.length === 0 ? FIRST_CATEGORY : '')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const listed = category && !categories.includes(category) ? [category, ...categories] : categories

  const submit = async () => {
    const typed = newCategory.trim()
    // A name that is there already, in small or large letters, is that category.
    const target = chosen !== NEW_CATEGORY ? chosen
      : listed.find((entry) => entry.toLocaleLowerCase() === typed.toLocaleLowerCase()) ?? typed
    const problem = validateChannelNameInput(name) ?? validateCategoryNameInput(target) ?? validateChannelDescriptionInput(description)
    setError(problem)
    if (problem) return
    setBusy(true)
    try {
      await onCreated(await channelApi.create(serverId, name.trim(), type, useAuthStore.getState().token, target, description.trim() || undefined))
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Failed to create channel.'))
      setBusy(false)
    }
  }

  const Icon = type === 'text' ? Hash : Volume2
  return (
    <FormDialog
      title={t('Create a channel')}
      subtitle={t('In {{server}}', { server: serverName })}
      submitLabel={t('Create channel')}
      disabled={!name.trim()}
      busy={busy}
      error={error && t(error)}
      returnFocusRef={returnFocusRef}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <DialogField label={t('Channel type')}>
        <SettingsCards<ChannelType>
          layout="row"
          label={t('Channel type')}
          value={type}
          disabled={busy}
          onChange={setType}
          options={[
            { value: 'text', label: t('Text'), description: t('Messages and files'), icon: <Hash size={22} aria-hidden="true" /> },
            { value: 'voice', label: t('Voice'), description: t('Talk and share screens'), icon: <Volume2 size={22} aria-hidden="true" /> },
          ]}
        />
      </DialogField>
      <DialogField label={t('Channel name')} htmlFor="create-channel-name" hint={<span id="create-channel-name-count">{Array.from(name).length}/{CHANNEL_NAME_MAX}</span>}>
        <div className="form-dialog__icon-input">
          <Icon size={18} aria-hidden="true" />
          <input
            id="create-channel-name"
            type="text"
            value={name}
            maxLength={CHANNEL_NAME_MAX}
            aria-describedby="create-channel-name-count"
            placeholder={t('e.g. general')}
            autoComplete="off"
            disabled={busy}
            data-first-focus
            onChange={(event) => setName(event.target.value)}
          />
        </div>
      </DialogField>
      <DialogField
        label={t('Category')}
        hint={chosen === NEW_CATEGORY && <span id="create-channel-category-count">{Array.from(newCategory).length}/{CATEGORY_NAME_MAX}</span>}
      >
        <ChipGroup
          label={t('Category')}
          value={chosen}
          disabled={busy}
          onChange={setChosen}
          options={[
            ...listed.map((entry) => ({ value: entry, label: entry, icon: entry === chosen ? <Check size={15} aria-hidden="true" /> : undefined })),
            { value: NEW_CATEGORY, label: t('New category'), icon: <Plus size={15} aria-hidden="true" /> },
          ]}
        />
        {chosen === NEW_CATEGORY && (
          <input
            type="text"
            aria-label={t('Name of the new category')}
            value={newCategory}
            maxLength={CATEGORY_NAME_MAX}
            aria-describedby="create-channel-category-count"
            placeholder={t('e.g. Squad 1')}
            autoComplete="off"
            autoFocus={listed.length > 0}
            disabled={busy}
            onChange={(event) => setNewCategory(event.target.value)}
          />
        )}
      </DialogField>
      <DialogField label={t('What is it for?')} htmlFor="create-channel-description" hint={t('Optional')}>
        <input
          id="create-channel-description"
          type="text"
          value={description}
          maxLength={CHANNEL_DESCRIPTION_MAX}
          autoComplete="off"
          disabled={busy}
          onChange={(event) => setDescription(event.target.value)}
        />
      </DialogField>
    </FormDialog>
  )
}
