import { CircleSlash } from 'lucide-react'
import { t } from '../i18n'
import { unblockWithNotice } from '../unblock'

/** Stands where the message box would be in the conversation with a blocked person. */
export default function BlockedPersonNotice({ userId, username }: { userId: string; username: string }) {
  return (
    <div className="blocked-person-notice" role="status">
      <CircleSlash size={16} aria-hidden="true" />
      <span>{t('You blocked {{username}}, so you cannot write to each other.', { username })}</span>
      <button type="button" className="btn btn-secondary" onClick={() => { void unblockWithNotice({ id: userId, username }) }}>{t('Unblock')}</button>
    </div>
  )
}
