import { useCallback, useEffect, useState } from 'react'
import { serverApi, type Channel, type ServerOnboardingGuide } from '../../../api'
import { t } from '../../../i18n'
import { useAuthStore } from '../../../stores/auth'
import { useToastStore } from '../../../stores/toast'
import type { Server } from '../../../types'
import ServerWelcomeGuide from '../../ServerWelcomeGuide'
import { SettingsActions, SettingsBox, SettingsButton, SettingsError } from '../SettingsParts'
import { useUnsavedChanges } from '../settingsContext'
import ServerRulesBox from './ServerRulesBox'
import WelcomeGuideForm from './WelcomeGuideForm'
import { guideContent, isGuideEmpty, type GuideContent } from './welcomeGuide'

const nothing = () => {}

export default function ServerCommunitySection({ server, channels, onGuideSaved }: {
  server: Server
  channels: Channel[]
  onGuideSaved: (guide: ServerOnboardingGuide) => void
}) {
  const token = useAuthStore((state) => state.token)
  const [saved, setSaved] = useState<GuideContent | null>(null)
  const [draft, setDraft] = useState<GuideContent | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [writingRule, setWritingRule] = useState(false)

  useEffect(() => {
    let current = true
    serverApi.getOnboardingGuide(server.id, token)
      .then((guide) => {
        if (!current) return
        setSaved(guideContent(guide))
        setDraft(guideContent(guide))
      })
      .catch((cause) => { if (current) setError(cause instanceof Error ? cause.message : t('Failed to load welcome guide.')) })
    return () => { current = false }
  }, [server.id, token])

  const content = draft && guideContent(draft)
  const changed = JSON.stringify(content) !== JSON.stringify(saved)
  useUnsavedChanges(changed || writingRule)

  const save = useCallback(async () => {
    if (!content) return
    setSaving(true)
    setError(null)
    try {
      const guide = await serverApi.updateOnboardingGuide(server.id, content, token)
      setSaved(guideContent(guide))
      setDraft(guideContent(guide))
      onGuideSaved(guide)
      useToastStore.getState().pushToast({
        level: 'info',
        title: t('Welcome guide saved'),
        message: guide.enabled ? t('New members will see the welcome guide.') : t('The welcome guide is disabled.'),
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Failed to save welcome guide.'))
    } finally {
      setSaving(false)
    }
  }, [content, onGuideSaved, server.id, token])

  const empty = !content || isGuideEmpty(content)
  return (
    <>
      <SettingsActions>
        <SettingsButton
          tone="primary"
          disabled={!changed || saving || (content?.enabled && empty)}
          title={content?.enabled && empty ? t('Write a title or text, or pick a channel first.') : undefined}
          aria-busy={saving}
          onClick={() => void save()}
        >
          {saving ? t('Saving...') : t('Save guide')}
        </SettingsButton>
      </SettingsActions>
      <SettingsError>{error && t(error)}</SettingsError>
      <div className="settings-columns">
        <div className="settings-column">
          {draft
            ? <WelcomeGuideForm draft={draft} channels={channels} onChange={setDraft} />
            : !error && <p className="settings-empty">{t('Loading welcome guide...')}</p>}
        </div>
        <div className="settings-column">
          <SettingsBox title={t('What a new member sees')} className="welcome-preview">
            {content && !empty ? (
              <>
                {!content.enabled && <p className="settings-hint">{t('The guide is off, so nobody sees it yet.')}</p>}
                <div className={content.enabled ? undefined : 'is-off'} inert>
                  <ServerWelcomeGuide
                    guide={{ ...content, server_id: server.id, updated_at: '' }}
                    channels={channels}
                    serverName={server.name}
                    onSelectChannel={nothing}
                    onJoinVoice={nothing}
                    onDismiss={nothing}
                  />
                </div>
              </>
            ) : <p className="settings-hint">{t('Fill in the guide and it appears here.')}</p>}
          </SettingsBox>
          <ServerRulesBox serverId={server.id} onWritingChange={setWritingRule} />
        </div>
      </div>
    </>
  )
}
