import { t } from '../i18n'
import { normalizePresence } from '../friendsList'

/** `connectionLost`: nobody else's presence arrives then, so "offline" would be a guess. */
export function presenceLabel(status?: string | null, connectionLost = false): string {
  const normalized = normalizePresence(status)
  if (normalized === 'dnd') return t('Do Not Disturb')
  if (normalized === 'offline') return connectionLost ? t('Status unknown') : t('Offline')
  return t('Online')
}

/** Sent as `peer_id` when the other person deleted their account. */
export const DELETED_PEER_ID = '00000000-0000-0000-0000-000000000000'
