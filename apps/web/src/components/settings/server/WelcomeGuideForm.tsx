import { Hash, Plus, Volume2, X } from 'lucide-react'
import type { Channel } from '../../../api'
import { t } from '../../../i18n'
import AutoGrowTextarea from '../../AutoGrowTextarea'
import { SettingsBox, SettingsButton, SettingsSwitch } from '../SettingsParts'
import type { GuideContent } from './welcomeGuide'

const MAX_CHANNELS = 6
const MAX_TASKS = 6

export default function WelcomeGuideForm({ draft, channels, onChange }: {
  draft: GuideContent
  channels: Channel[]
  onChange: (draft: GuideContent) => void
}) {
  const edit = (change: Partial<GuideContent>) => onChange({ ...draft, ...change })
  const chosen = draft.recommended_channel_ids
  const full = chosen.length >= MAX_CHANNELS
  const tasks = draft.starter_tasks.length > 0 ? draft.starter_tasks : ['']

  return (
    <SettingsBox
      title={t('Welcome guide')}
      action={<SettingsSwitch label={t('Welcome guide')} checked={draft.enabled} onChange={(enabled) => edit({ enabled })} />}
    >
      <div className="settings-field">
        <div className="settings-field__head"><label htmlFor="guide-title">{t('Title')}</label></div>
        <input id="guide-title" className="settings-input" value={draft.title} maxLength={80} placeholder={t('Welcome to the community')} onChange={(event) => edit({ title: event.target.value })} />
      </div>
      <div className="settings-field">
        <div className="settings-field__head"><label htmlFor="guide-text">{t('Text')}</label></div>
        <AutoGrowTextarea
          id="guide-text"
          className="settings-input"
          value={draft.body}
          maxLength={1000}
          rows={3}
          placeholder={t('Tell new members where to start and what this server is for.')}
          onChange={(event) => edit({ body: event.target.value })}
        />
      </div>
      <div className="settings-field">
        <div className="settings-field__head">
          <span id="guide-channels">{t('Channels to show')}</span>
          <span>{chosen.length}/{MAX_CHANNELS}</span>
        </div>
        <div className="settings-chips" role="group" aria-labelledby="guide-channels">
          {channels.map((channel) => {
            const selected = chosen.includes(channel.id)
            const voice = channel.channel_type === 'voice'
            const Icon = voice ? Volume2 : Hash
            return (
              <button
                key={channel.id}
                type="button"
                className="settings-chip"
                aria-label={voice ? t('Voice channel {{name}}', { name: channel.name }) : t('Text channel {{name}}', { name: channel.name })}
                aria-pressed={selected}
                disabled={!selected && full}
                onClick={() => edit({ recommended_channel_ids: selected ? chosen.filter((id) => id !== channel.id) : [...chosen, channel.id] })}
              >
                <Icon size={13} aria-hidden="true" />
                <span>{channel.name}</span>
              </button>
            )
          })}
          {channels.length === 0 && <p className="settings-hint">{t('Create a text or voice channel before recommending one.')}</p>}
        </div>
      </div>
      <div className="settings-field">
        <div className="settings-field__head">
          <span>{t('Starter tasks')}</span>
          <span>{draft.starter_tasks.filter((task) => task.trim()).length}/{MAX_TASKS}</span>
        </div>
        {tasks.map((task, index) => (
          <div key={index} className="settings-input-row">
            <input
              className="settings-input"
              value={task}
              maxLength={120}
              placeholder={t('Introduce yourself')}
              aria-label={t('Starter task {{value}}', { value: index + 1 })}
              onChange={(event) => edit({ starter_tasks: tasks.map((item, at) => at === index ? event.target.value : item) })}
            />
            {(tasks.length > 1 || task) && (
              <button
                type="button"
                className="settings-icon-button"
                aria-label={t('Remove starter task {{value}}', { value: index + 1 })}
                title={t('Remove')}
                onClick={() => edit({ starter_tasks: tasks.filter((_, at) => at !== index) })}
              >
                <X size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        ))}
        {tasks.length < MAX_TASKS && (
          <SettingsButton tone="outline" onClick={() => edit({ starter_tasks: [...tasks, ''] })}>
            <Plus size={15} aria-hidden="true" />
            {t('Add task')}
          </SettingsButton>
        )}
      </div>
    </SettingsBox>
  )
}
