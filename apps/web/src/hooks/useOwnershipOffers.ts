import { useEffect } from 'react'
import { serverApi } from '../api'
import { t } from '../i18n'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { useSocketStore } from '../stores/socket'
import { useToastStore } from '../stores/toast'

/** Keeps the servers offered to this person up to date; a new one gets a notice. */
export function useOwnershipOffers(): void {
  const userId = useAuthStore((state) => state.user?.id ?? null)
  const token = useAuthStore((state) => state.token)
  const { onReconnect, subscribe } = useSocketStore()
  useEffect(() => {
    if (!userId) return
    let latest = 0
    const load = async () => {
      const request = ++latest
      const offers = await serverApi.ownershipOffers(token).catch(() => null)
      if (!offers || request !== latest) return
      const store = useAppStore.getState()
      const known = new Set(store.ownershipOffers.map((offer) => offer.server_id))
      store.setOwnershipOffers(offers)
      for (const offer of offers) {
        if (known.has(offer.server_id)) continue
        useToastStore.getState().pushToast({
          level: 'info',
          title: t('{{username}} wants to give you {{name}}', { username: offer.from_username, name: offer.server_name }),
          message: t('Accept or decline it under Requests on the Friends page.'),
        }, 12_000)
      }
    }
    void load()
    const unsubscribeEvents = subscribe((event: unknown) => {
      const message = event as { type?: string; data?: { server_id?: string; user_id?: string } }
      const left = message.type === 'MemberLeft'
        && useAppStore.getState().ownershipOffers.some((offer) => offer.server_id === message.data?.server_id)
      if (message.type === 'OwnershipTransferUpdated' || left) void load()
    })
    const unsubscribeReconnect = onReconnect(() => void load())
    return () => {
      latest = -1
      unsubscribeEvents()
      unsubscribeReconnect()
    }
  }, [onReconnect, subscribe, token, userId])
}
