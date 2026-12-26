import type { BlockedUser } from './api/contracts'
import { t } from './i18n'
import { useAuthStore } from './stores/auth'
import { unblockPerson } from './stores/blocks'
import { useToastStore } from './stores/toast'

/** Lifts a block and says what that does and does not bring back. */
export async function unblockWithNotice(person: Pick<BlockedUser, 'username'> & ({ id: string } | { user_id: string })) {
  const { username } = person
  const { pushToast } = useToastStore.getState()
  try {
    await unblockPerson('id' in person ? person.id : person.user_id, useAuthStore.getState().token)
    pushToast({ level: 'info', title: t('{{username}} is unblocked', { username }), message: t('You can write to each other again. To be friends, send a new request.') })
  } catch (error) {
    pushToast({ level: 'error', title: t('Could not unblock {{username}}', { username }), message: error instanceof Error ? t(error.message) : t('Try again.') })
  }
}
