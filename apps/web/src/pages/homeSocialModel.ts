import { t } from '../i18n'
import { normalizePresence } from '../friendsList'

export function presenceLabel(status?: string | null): string {
  const normalized = normalizePresence(status)
  if (normalized === 'dnd') return t('Do Not Disturb')
  if (normalized === 'offline') return t('Offline')
  return t('Online')
}
