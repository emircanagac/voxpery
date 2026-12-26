import { useCallback, useEffect, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { serverApi, type ServerRule } from '../../../api'
import { t } from '../../../i18n'
import { useAuthStore } from '../../../stores/auth'
import AutoGrowTextarea from '../../AutoGrowTextarea'
import ConfirmDialog from '../../ConfirmDialog'
import { SettingsBox, SettingsButton, SettingsError } from '../SettingsParts'

/** `id` is null for a rule that is being added. */
type RuleDraft = { id: string | null; text: string }

export default function ServerRulesBox({ serverId, onWritingChange }: { serverId: string; onWritingChange: (writing: boolean) => void }) {
  const token = useAuthStore((state) => state.token)
  const [rules, setRules] = useState<ServerRule[] | null>(null)
  const [draft, setDraft] = useState<RuleDraft | null>(null)
  const [deleting, setDeleting] = useState<{ id: string; number: number } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => setRules(await serverApi.listRules(serverId, token)), [serverId, token])
  useEffect(() => {
    load().catch((cause) => setError(cause instanceof Error ? cause.message : t('Failed to load rules.')))
  }, [load])

  const savedText = rules?.find((rule) => rule.id === draft?.id)?.rule_text ?? ''
  const writing = !!draft && draft.text.trim() !== savedText
  useEffect(() => {
    onWritingChange(writing)
    return () => onWritingChange(false)
  }, [onWritingChange, writing])

  const run = async (action: () => Promise<unknown>, fallback: string) => {
    setError(null)
    try {
      await action()
      await load()
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : fallback)
      return false
    }
  }
  const save = async () => {
    const text = draft?.text.trim()
    if (!draft || !text) return
    const { id } = draft
    const saved = id
      ? await run(() => serverApi.updateRule(serverId, id, { rule_text: text }, token), t('Failed to update rule'))
      : await run(() => serverApi.createRule(serverId, text, token), t('Failed to create rule'))
    if (saved) setDraft(null)
  }

  const editor = draft && (
    <div className="server-rule__editor">
      <AutoGrowTextarea
        className="settings-input"
        aria-label={draft.id ? t('Edit rule') : t('New rule')}
        value={draft.text}
        rows={2}
        maxLength={1000}
        autoFocus
        onChange={(event) => setDraft({ ...draft, text: event.target.value })}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          // Escape leaves only this rule, not the settings around it.
          event.preventDefault()
          event.stopPropagation()
          setDraft(null)
        }}
      />
      <div className="server-rule__buttons">
        <SettingsButton tone="outline" onClick={() => setDraft(null)}>{t('Cancel')}</SettingsButton>
        <SettingsButton tone="primary" disabled={!draft.text.trim() || !writing} onClick={() => void save()}>
          {draft.id ? t('Save rule') : t('Add rule')}
        </SettingsButton>
      </div>
    </div>
  )

  return (
    <SettingsBox
      title={t('Rules')}
      className="server-rules"
      action={draft?.id !== null && (
        <SettingsButton tone="outline" disabled={writing} onClick={() => setDraft({ id: null, text: '' })}>
          <Plus size={15} aria-hidden="true" />
          {t('Add rule')}
        </SettingsButton>
      )}
    >
      <SettingsError>{error && t(error)}</SettingsError>
      {!rules && !error && <p className="settings-hint">{t('Loading rules...')}</p>}
      {rules?.length === 0 && !draft && <p className="settings-hint">{t('No rules yet. People read them before they join.')}</p>}
      <ol className="server-rules__list">
        {rules?.map((rule, index) => (
          <li key={rule.id} className="server-rule">
            <span className="settings-number" aria-hidden="true">{index + 1}</span>
            {draft?.id === rule.id ? editor : (
              <>
                <p>{rule.rule_text}</p>
                <button
                  type="button"
                  className="settings-icon-button"
                  aria-label={t('Edit rule {{number}}', { number: index + 1 })}
                  title={t('Edit')}
                  disabled={writing}
                  onClick={() => setDraft({ id: rule.id, text: rule.rule_text })}
                >
                  <Pencil size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="settings-icon-button"
                  aria-label={t('Delete rule {{number}}', { number: index + 1 })}
                  title={t('Delete')}
                  onClick={() => setDeleting({ id: rule.id, number: index + 1 })}
                >
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              </>
            )}
          </li>
        ))}
        {draft?.id === null && (
          <li className="server-rule">
            <span className="settings-number" aria-hidden="true">{(rules?.length ?? 0) + 1}</span>
            {editor}
          </li>
        )}
      </ol>
      {deleting && (
        <ConfirmDialog
          title={t('Delete rule')}
          confirmLabel={t('Delete rule')}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            setDeleting(null)
            void run(() => serverApi.deleteRule(serverId, deleting.id, token), t('Failed to delete rule'))
          }}
        >
          {t('Delete rule {{number}}? New members will no longer see it before they join. This cannot be undone.', { number: deleting.number })}
        </ConfirmDialog>
      )}
    </SettingsBox>
  )
}
