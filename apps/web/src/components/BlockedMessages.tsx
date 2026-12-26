import { CircleSlash } from 'lucide-react'
import { blockedMessageText } from '../blockedMessages'
import { t } from '../i18n'

/** The line that messages of blocked people stand folded behind. */
export default function BlockedMessages({ count, shown, onToggle }: { count?: number; shown: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="blocked-messages" aria-expanded={shown} onClick={onToggle}>
      <CircleSlash size={14} aria-hidden="true" />
      <span>{blockedMessageText(count)}</span>
      <span className="blocked-messages__action">{shown ? t('Hide') : t('Show')}</span>
    </button>
  )
}
