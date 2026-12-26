import { t } from '../i18n'
import { useId } from 'react'
import { useCompactLayout } from '../hooks/useCompactLayout'
import { NavLink, useNavigate, useLocation } from 'react-router'
import { MessageCircle } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../stores/app'
import type { ServerSettingsPlace } from './settings/server/serverSections'
import ServerSidebar from './ServerSidebar'
import { formatBadgeCount } from '../formatUnreadBadgeCount'
import { ROUTES } from '../routes'
import { getPersistedSocialView } from '../socialView'

interface UnifiedSidebarProps {
  onCreateServer: (trigger: HTMLElement) => void
  onJoinServer: (trigger: HTMLElement) => void
  onOpenServerSettings?: (serverId: string, place?: ServerSettingsPlace) => void
  totalDmUnread?: number
  incomingRequestCount?: number
}

export default function UnifiedSidebar({
  onCreateServer,
  onJoinServer,
  onOpenServerSettings,
  totalDmUnread = 0,
  incomingRequestCount = 0,
}: UnifiedSidebarProps) {
  const navigate = useNavigate()
  const location = useLocation()
  const { activeServerId, activeDmChannelId, setActiveServer, setMobileSidebarPanel } = useAppStore(
    useShallow((s) => ({
      activeServerId: s.activeServerId,
      activeDmChannelId: s.activeDmChannelId,
      setActiveServer: s.setActiveServer,
      setMobileSidebarPanel: s.setMobileSidebarPanel,
    }))
  )
  const isMobileViewport = useCompactLayout()
  const isServerRoute = location.pathname.startsWith(ROUTES.servers)
  const displayActiveServerId = isServerRoute ? activeServerId : null
  const isSocialRoute = location.pathname === ROUTES.home || location.pathname === ROUTES.dm
  const totalSocialUnread = totalDmUnread + incomingRequestCount
  // Unread DMs plus pending friend requests; read out after the "Social" name.
  const socialUnreadId = useId()
  const hasMessagesNotify = totalSocialUnread > 0
  const savedSocialView = getPersistedSocialView()
  const socialHref = savedSocialView === 'dm' && activeDmChannelId ? ROUTES.dm : ROUTES.home

  // On phones the lists take the place of the conversation; the servers beside them pick which one.
  const handleSelectServer = (serverId: string) => {
    setActiveServer(serverId)
    if (isMobileViewport) setMobileSidebarPanel('channels')
    if (!isServerRoute) navigate(ROUTES.servers)
  }

  const handleSelectSocial = () => {
    if (isMobileViewport) setMobileSidebarPanel('social')
  }

  return (
    <nav className="unified-sidebar" aria-label={t('Servers and direct messages')}>
      <div className="unified-sidebar-dm-section">
        <NavLink
          to={socialHref}
          onClick={handleSelectSocial}
          className={() =>
            `unified-dm-entry ${isSocialRoute ? 'active' : ''} ${hasMessagesNotify ? 'has-notify' : ''}`
          }
          title={t('Friends, requests, and direct messages')}
          aria-label={t('Social')}
          aria-describedby={totalSocialUnread > 0 ? socialUnreadId : undefined}
        >
          <MessageCircle size={22} />
          {totalSocialUnread > 0 && (
            <span
              id={socialUnreadId}
              className="server-unread-badge"
              aria-label={t('{{totalSocialUnread}} unread', { totalSocialUnread })}
            >
              {formatBadgeCount(totalSocialUnread)}
            </span>
          )}
        </NavLink>
      </div>
      <div className="unified-sidebar-separator" aria-hidden />
      <div className="unified-sidebar-server-block">
        <ServerSidebar
          onCreateServer={onCreateServer}
          onJoinServer={onJoinServer}
          onOpenServerSettings={onOpenServerSettings}
          onSelectServer={handleSelectServer}
          displayActiveServerId={displayActiveServerId}
        />
      </div>
    </nav>
  )
}
