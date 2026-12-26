import { useState } from 'react'
import { Check, Crown } from 'lucide-react'
import { serverApi } from '../api'
import type { OwnershipOffer } from '../api/contracts'
import { t } from '../i18n'
import { tRich } from '../i18nRich'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { useToastStore } from '../stores/toast'
import { timeLeft } from '../timeLeft'
import ConfirmDialog from './ConfirmDialog'
import ServerPicture from './ServerPicture'

/** Servers whose owner wants to hand them to this person, above the friend requests. */
export default function OwnershipOffers() {
  const offers = useAppStore((state) => state.ownershipOffers)
  const token = useAuthStore((state) => state.token)
  const pushToast = useToastStore((state) => state.pushToast)
  const [accepting, setAccepting] = useState<OwnershipOffer | null>(null)
  const [busy, setBusy] = useState(false)
  if (offers.length === 0) return null

  const answer = async (offer: OwnershipOffer, accept: boolean) => {
    setAccepting(null)
    setBusy(true)
    try {
      if (accept) {
        await serverApi.acceptOwnership(offer.server_id, token)
        pushToast({ level: 'info', title: t('You own {{name}} now', { name: offer.server_name }), message: t('You can manage everything in its server settings.') })
      } else {
        await serverApi.cancelOwnershipTransfer(offer.server_id, token)
      }
    } catch (error) {
      pushToast({ level: 'error', title: t('Could not answer the offer'), message: error instanceof Error ? error.message : t('Please try again.') })
    }
    const store = useAppStore.getState()
    await serverApi.ownershipOffers(token).then(store.setOwnershipOffers).catch(() => {})
    setBusy(false)
  }

  return (
    <section className="request-group" aria-labelledby="ownership-offers-title">
      <h3 className="request-group__title" id="ownership-offers-title">
        {t('Wants to give you a server')}
        <span className="home-list-count">{offers.length}</span>
      </h3>
      <div className="request-box">
        {offers.map((offer) => (
          <div key={offer.server_id} className="request-row">
            <ServerPicture server={{ id: offer.server_id, name: offer.server_name, icon_url: offer.server_icon_url ?? undefined }} className="request-row__picture" />
            <div className="request-row__copy">
              <strong>{offer.server_name}</strong>
              <span>{t('From {{username}}', { username: offer.from_username })} · {timeLeft(offer.expires_at)}</span>
            </div>
            <div className="request-row__actions">
              <button type="button" className="btn btn-secondary" disabled={busy} aria-label={t('Decline {{name}}', { name: offer.server_name })} onClick={() => void answer(offer, false)}>
                {t('Decline')}
              </button>
              <button type="button" className="btn btn-primary" disabled={busy} aria-label={t('Accept {{name}}', { name: offer.server_name })} onClick={() => setAccepting(offer)}>
                <Check size={15} aria-hidden="true" />
                {t('Accept')}
              </button>
            </div>
          </div>
        ))}
      </div>
      {accepting && (
        <ConfirmDialog tone="primary" title={t('Take over {{name}}', { name: accepting.server_name })} confirmLabel={t('Take over')} onCancel={() => setAccepting(null)} onConfirm={() => void answer(accepting, true)}>
          <p className="ownership-note">
            <Crown size={16} aria-hidden="true" />
            {tRich('You become the owner of {{name}}: you can manage and delete everything in it. {{username}} stays as a regular member.', {
              name: <strong>{accepting.server_name}</strong>, username: <strong>{accepting.from_username}</strong>,
            })}
          </p>
        </ConfirmDialog>
      )}
    </section>
  )
}
