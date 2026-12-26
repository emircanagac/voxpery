import { useState, type ReactNode } from 'react'
import { Check, Copy, Plus, Ticket, UserPlus } from 'lucide-react'
import { t } from '../../i18n'
import { tRich } from '../../i18nRich'
import { useAppStore } from '../../stores/app'
import { useToastStore } from '../../stores/toast'
import type { User } from '../../types'
import PersonAvatar from '../PersonAvatar'

/** What someone without friends sees first: three ways to start, and the name others add them by. */
export default function FriendsWelcome({ user, inCommunity, onAddFriend, onOpenCommunity }: {
  user: User
  inCommunity: boolean
  onAddFriend: () => void
  onOpenCommunity: () => void
}) {
  const setShowJoinServer = useAppStore((state) => state.setShowJoinServer)
  const setShowCreateServer = useAppStore((state) => state.setShowCreateServer)
  const pushToast = useToastStore((state) => state.pushToast)
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(user.username)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      pushToast({ level: 'error', title: t('Copy failed'), message: t('Select your username and copy it by hand.') })
    }
  }

  return (
    <div className="friends-welcome">
      <img src="/voxpery-logo.svg" alt="" width={56} height={56} />
      <h2>{t('Welcome to Voxpery, {{username}}!', { username: user.username })}</h2>
      <p>{t('Voxpery is better with friends. Start with one of these.')}</p>
      <div className="friends-welcome__ways">
        <Way icon={<UserPlus size={19} />} title={t('Add a friend')} text={t('You need their username.')}>
          <button type="button" className="btn btn-primary" onClick={onAddFriend}>{t('Add a friend')}</button>
        </Way>
        <Way icon={<Ticket size={19} />} title={t('Join a server')} text={t('Paste an invite link you got.')}>
          <button type="button" className="btn btn-secondary" onClick={() => setShowJoinServer(true)}>{t('Enter invite')}</button>
        </Way>
        <Way icon={<Plus size={19} />} title={t('Create a server')} text={t('A place for your own group.')}>
          <button type="button" className="btn btn-secondary" onClick={() => setShowCreateServer(true)}>{t('Create')}</button>
        </Way>
      </div>
      <div className="friends-welcome__name">
        <PersonAvatar username={user.username} avatarUrl={user.avatar_url} />
        <span>{tRich('Your username is {{username}}. Friends can add you with it.', { username: <strong>{user.username}</strong> })}</span>
        <button type="button" className="btn btn-secondary" aria-label={t('Copy your username')} onClick={() => void copy()}>
          {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
          {copied ? t('Copied') : t('Copy')}
        </button>
      </div>
      <p className="friends-welcome__community">
        {t('Just looking around?')}{' '}
        <button type="button" onClick={onOpenCommunity}>{inCommunity ? t('Open the Voxpery community') : t('Join the Voxpery community')}</button>
      </p>
    </div>
  )
}

function Way({ icon, title, text, children }: { icon: ReactNode; title: string; text: string; children: ReactNode }) {
  return (
    <div className="friends-welcome__way">
      <span className="friends-welcome__icon" aria-hidden="true">{icon}</span>
      <h3>{title}</h3>
      <p>{text}</p>
      {children}
    </div>
  )
}
