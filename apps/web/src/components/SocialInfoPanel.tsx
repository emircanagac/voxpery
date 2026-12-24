import { t } from '../i18n'
import type { MouseEvent, ReactNode } from 'react'
import { ArrowUpRight, ChevronRight, Compass, Heart, Info, Star } from 'lucide-react'
import { openExternalUrl } from '../openExternalUrl'
import { ROUTES } from '../routes'
import { isTauri } from '../secureStorage'
import { useToastStore } from '../stores/toast'
import type { DmChannel } from '../api/contracts'
import DmPeerPanel from './DmPeerPanel'
import SocialActivityPanel from './SocialActivityPanel'

function ProjectLink({ href, label, icon, className = '' }: {
  href: string
  label: string
  icon: ReactNode
  className?: string
}) {
  const pushToast = useToastStore((state) => state.pushToast)

  const openLink = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    void openExternalUrl(href).catch(() => {
      pushToast({ level: 'error', title: t('Could not open {{label}}', { label }), message: t('Please try again.') })
    })
  }

  return (
    <a className={`social-resource-link ${className}`} href={href} target="_blank" rel="noopener noreferrer" onClick={openLink}>
      {icon}
      <span>{label}</span>
      <ArrowUpRight size={16} className="social-resource-link-trailing" aria-hidden="true" />
    </a>
  )
}

export default function SocialInfoPanel({ onOpenCommunity, peerChannel }: {
  onOpenCommunity: () => void
  /** The open one-to-one DM: its other person takes the place of Friend Activity. */
  peerChannel?: DmChannel
}) {
  const aboutUrl = isTauri()
    ? 'https://voxpery.com/about'
    : new URL(ROUTES.about, window.location.origin).href

  return (
    <aside className="home-side home-side--resources" aria-label={t('Voxpery information')}>
      {peerChannel ? <DmPeerPanel channel={peerChannel} /> : <SocialActivityPanel />}
      <nav className="social-resource-nav" aria-label={t('Voxpery resources')}>
        <button type="button" className="social-resource-link" onClick={onOpenCommunity}>
          <Compass size={18} aria-hidden="true" />
          <span>{t('Community')}</span>
          <ChevronRight size={16} className="social-resource-link-trailing" aria-hidden="true" />
        </button>
        <ProjectLink href="https://github.com/emircanagac/voxpery" label={t('Star on GitHub')}
          icon={<Star size={18} aria-hidden="true" />} className="social-resource-link--star" />
        <ProjectLink href={aboutUrl} label={t('About Voxpery')} icon={<Info size={18} aria-hidden="true" />} />
      </nav>
    </aside>
  )
}

export function ProjectSupportLink() {
  return (
    <ProjectLink href="https://github.com/sponsors/emircanagac" label={t('Support Voxpery')}
      icon={<Heart size={18} aria-hidden="true" />} className="project-support-link" />
  )
}
