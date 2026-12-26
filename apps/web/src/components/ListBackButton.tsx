import { useId } from 'react'
import { ChevronLeft } from 'lucide-react'
import { formatBadgeCount } from '../formatUnreadBadgeCount'
import { t } from '../i18n'
import { useAppStore } from '../stores/app'
import { unreadTotal } from '../unreadTotal'

/** On phones: from a conversation back to the servers and conversations, with the count of what is unread there. */
export default function ListBackButton({ label, onClick }: { label: string; onClick: () => void }) {
  const unread = useAppStore(unreadTotal)
  const unreadId = useId()
  return (
    <button
      type="button"
      className="chat-header-member-btn chat-header-channels-btn"
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-describedby={unread > 0 ? unreadId : undefined}
    >
      <ChevronLeft size={20} aria-hidden="true" />
      {unread > 0 && (
        <span id={unreadId} className="server-unread-badge" aria-label={t('{{totalSocialUnread}} unread', { totalSocialUnread: unread })}>
          {formatBadgeCount(unread)}
        </span>
      )}
    </button>
  )
}
