import { ImageUp } from 'lucide-react'
import { t } from '../i18n'

/** Covers a conversation while files are held over it and says where they will go. */
export default function ChatFileDrop({ place }: { place: string }) {
  return (
    <div className="chat-file-drop">
      <span className="chat-file-drop__icon"><ImageUp size={30} aria-hidden="true" /></span>
      <strong>{t('Drop to add to {{place}}', { place })}</strong>
      <span>{t('You can write something before you send it.')}</span>
    </div>
  )
}
