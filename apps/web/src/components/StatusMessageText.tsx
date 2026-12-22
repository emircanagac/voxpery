import type { StatusMessage } from '../types'
import { useStatusMessageText } from '../statusMessage'

/** One line under a name: the status message, or the presence label without one. */
export default function StatusMessageText({ message, fallback }: { message?: StatusMessage | null; fallback: string }) {
  const text = useStatusMessageText(message)
  return <span className="status-message-text" title={text ? `${fallback} · ${text}` : fallback}>{text ?? fallback}</span>
}
