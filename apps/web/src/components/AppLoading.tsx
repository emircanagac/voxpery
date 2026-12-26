import { Suspense, lazy, useLayoutEffect } from 'react'
import { Search } from 'lucide-react'
import { useLocation } from 'react-router'
import { useCompactLayout, useNarrowLayout } from '../hooks/useCompactLayout'
import { t } from '../i18n'
import { ROUTES } from '../routes'
import { isTauri } from '../secureStorage'
import GlobalLoading from './GlobalLoading'
import SkeletonRows, { SkeletonConversation } from './Skeleton'

const WindowControls = lazy(() => import('./WindowControls'))

const isUnder = (path: string, base: string) => path === base || path.startsWith(`${base}/`)

/**
 * What a signed-in person sees while the app starts: its own layout with empty places, built from
 * the containers of the real one (AppShell, UnifiedLayout, AppLayout, HomePage), so nothing moves
 * when the content arrives. Pages outside the app show the plain loading card.
 */
export default function AppLoading() {
  const { pathname } = useLocation()
  const inServer = isUnder(pathname, ROUTES.servers)
  const inApp = inServer || isUnder(pathname, ROUTES.home) || pathname === ROUTES.landing
  if (!inApp) return <GlobalLoading label={t('Loading…')} description={t('Please wait.')} />
  return <AppSkeleton view={inServer ? 'server' : isUnder(pathname, ROUTES.dm) ? 'dm' : 'friends'} />
}

function AppSkeleton({ view }: { view: 'server' | 'dm' | 'friends' }) {
  const fillsPhone = useCompactLayout() && view !== 'friends'

  // As in usePhoneConversation: on phones a conversation has the screen to itself.
  useLayoutEffect(() => {
    if (!fillsPhone) return
    const names = isTauri() ? ['phone-conversation'] : ['phone-conversation', 'phone-conversation--no-topbar']
    document.documentElement.classList.add(...names)
    return () => document.documentElement.classList.remove(...names)
  }, [fillsPhone])

  return (
    <>
      <p className="sr-only" role="status">{t('Loading…')}</p>
      <div className={`shell-layout app-skeleton${view === 'server' ? '' : ' shell-layout-social'}`}>
        <header className={`shell-topbar${isTauri() ? ' shell-topbar--desktop' : ''}`} data-tauri-drag-region={isTauri() ? 'deep' : undefined}>
          <div className="shell-left">
            <div className="shell-brand">
              <img src="/voxpery-logo.svg" alt="" className="shell-brand-logo" width={32} height={32} />
              <span>{t('Voxpery')}</span>
            </div>
          </div>
          <div className="shell-topbar-center" aria-hidden="true">
            <div className="shell-quick-switch-btn">
              <Search size={14} />
              <span className="shell-quick-switch-label">{t('Quick Search')}</span>
              <span className="shell-quick-switch-mobile-label">{t('Search')}</span>
            </div>
          </div>
          <div className="shell-topbar-right">{isTauri() && <Suspense fallback={null}><WindowControls /></Suspense>}</div>
        </header>
        <div className="shell-content" aria-hidden="true">
          <div className="unified-layout">
            <div className="unified-sidebar">
              <div className="unified-sidebar-dm-section"><div className="server-icon server-icon-skeleton" /></div>
              <div className="unified-sidebar-separator" />
              <div className="unified-sidebar-server-block">
                <div className="server-sidebar">
                  <div className="server-sidebar-scroll">
                    {[0, 1, 2].map((index) => <div key={index} className="server-icon-wrapper"><div className="server-icon server-icon-skeleton" /></div>)}
                  </div>
                </div>
              </div>
            </div>
            <div className={`unified-content unified-content-${view === 'server' ? 'server' : 'friends'}`}>
              {view === 'server' ? <ServerColumns /> : <SocialColumns view={view} />}
            </div>
          </div>
        </div>
        <div className="callbar-overlay" aria-hidden="true" />
        <div className="support-dock" aria-hidden="true" />
        <div className="left-bottom-panel" aria-hidden="true">
          <div className="user-bar-wrap"><div className="user-panel"><SkeletonRows kind="person" count={1} /></div></div>
        </div>
      </div>
    </>
  )
}

function ServerColumns() {
  // Windows without room for a right column show the members on request.
  const withoutMembers = useNarrowLayout()
  return (
    <div className="app-layout">
      <div className="channel-sidebar">
        <div className="channel-header"><span className="skeleton skeleton__heading"><i /></span></div>
        <div className="channel-list">
          <SkeletonRows kind="channel" count={5} title />
          <SkeletonRows kind="channel" count={3} title />
        </div>
      </div>
      <SkeletonConversation />
      {!withoutMembers && <div className="member-sidebar"><SkeletonRows kind="person" count={7} title /></div>}
    </div>
  )
}

function SocialColumns({ view }: { view: 'dm' | 'friends' }) {
  return (
    <div className="home-page">
      <div className="social-sidebar">
        <div className="social-sidebar-header"><span className="skeleton skeleton__heading"><i /></span></div>
        <div className="social-nav-item"><span className="skeleton skeleton__heading"><i /></span></div>
        <div className="social-sidebar-divider" />
        <SkeletonRows kind="dm" count={6} title />
      </div>
      <div className={`home-main${view === 'dm' ? ' home-main-dm' : ''}`}>
        {view === 'dm'
          ? <div className="social-content social-content-dm"><SkeletonConversation /></div>
          : (
            <div className="social-content social-content--friends">
              <header className="friends-page-header"><span className="skeleton skeleton__heading"><i /></span></header>
              <span className="skeleton skeleton__toolbar"><i /></span>
              <SkeletonRows kind="friend" count={6} title />
            </div>
          )}
      </div>
      <div className="home-side home-side--resources"><SkeletonRows kind="person" count={5} title /></div>
    </div>
  )
}
