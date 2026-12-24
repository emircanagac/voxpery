import { t } from '../i18n'
import type { ServerRule } from '../api/contracts'

type InviteRulesProps = {
    rules: ServerRule[]
    accepted: boolean
    onAcceptedChange: (accepted: boolean) => void
}

/** A server's rules with the box to accept them, shown before joining. */
export default function InviteRules({ rules, accepted, onAcceptedChange }: InviteRulesProps) {
    return (
        <div className="invite-rules-section">
            <div className="invite-rules-header">
                <span className="invite-rules-eyebrow">{t('Server Rules')}</span>
                <span className="invite-rules-count">
                    {rules.length === 1 ? t('{{count}} rule', { count: rules.length }) : t('{{count}} rules', { count: rules.length })}
                </span>
            </div>
            <ol className="invite-rules-list">
                {rules.map((rule, index) => (
                    <li key={rule.id} className="invite-rule-item">
                        <span className="invite-rule-number">{index + 1}</span>
                        <span className="invite-rule-text">{rule.rule_text}</span>
                    </li>
                ))}
            </ol>
            <label className="invite-rules-accept">
                <input type="checkbox" checked={accepted} onChange={(e) => onAcceptedChange(e.target.checked)} />
                <span>{t('I have read and agree to the server rules')}</span>
            </label>
        </div>
    )
}
