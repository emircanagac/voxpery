import { t } from '../i18n'
import { normalizePresence } from '../friendsList'

export function presenceLabel(status?: string | null): string {
  const normalized = normalizePresence(status)
  if (normalized === 'dnd') return t('Do Not Disturb')
  if (normalized === 'offline') return t('Offline')
  return t('Online')
}

/** Sent as `peer_id` when the other person deleted their account. */
export const DELETED_PEER_ID = '00000000-0000-0000-0000-000000000000'
