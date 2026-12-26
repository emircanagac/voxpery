import { t } from './i18n'
import { Suspense, useEffect, useLayoutEffect, useRef } from 'react'
import { Routes, Route, Navigate, useLocation, useNavigate, useParams } from 'react-router'
import { useAppStore } from './stores/app'
import { useAuthStore } from './stores/auth'
// The first screen imports the API modules it uses, not the ./api barrel, so the rest of the API
// loads with the screens that use it (scripts/check-initial-bundle.mjs).
import { authApi, clearStoredDesktopOAuthVerifier, getStoredDesktopOAuthVerifier } from './api/auth'
import { setAuthFailureHandler } from './api/client'
import { isTauri } from './secureStorage'
import ToastViewport from './components/ToastViewport'
import ErrorBoundary from './components/ErrorBoundary'
import ConnectionGate from './components/ConnectionGate'
import AppLoading from './components/AppLoading'
import GlobalLoading from './components/GlobalLoading'
import { clearLocalSessionData } from './localSessionData'
import { ROUTES } from './routes'
import { useSocketStore } from './stores/socket'
import { useFeatureStore } from './stores/features'
import { configureObservability, reportObservabilityEvent } from './observability'
import { THEME_CHANGED_EVENT, applyThemeForPath } from './theme'
import { rememberExpiredSession, safeRedirectPath } from './authRedirect'
import { setPersistedSocialView } from './socialView'
import { AboutPage, ComparePage } from './pages/publicPageModules'
import { lazyPage } from './staleBuild'

const AppShell = lazyPage(() => import('./pages/AppShell'))
const UnifiedLayout = lazyPage(() => import('./pages/UnifiedLayout'))
const LoginPage = lazyPage(() => import('./pages/LoginPage'))
const RegisterPage = lazyPage(() => import('./pages/RegisterPage'))
const ForgotPasswordPage = lazyPage(() => import('./pages/ForgotPasswordPage'))
const ResetPasswordPage = lazyPage(() => import('./pages/ResetPasswordPage'))
const VerifyEmailPage = lazyPage(() => import('./pages/VerifyEmailPage'))
const InvitePage = lazyPage(() => import('./pages/InvitePage'))
const LegalPage = lazyPage(() => import('./pages/LegalPage'))
const NotFoundPage = lazyPage(() => import('./pages/NotFoundPage'))
const LegalConsentBoundary = lazyPage(() => import('./components/LegalConsentBoundary'))

function RedirectDmToSocial() {
  const { userId } = useParams<{ userId?: string }>()
  return <Navigate to={ROUTES.dm} state={userId ? { openDmUserId: userId } : undefined} replace />
}

function RedirectAuthenticatedAuthPage() {
  const location = useLocation()
  const params = new URLSearchParams(location.search)
  const redirectTo = safeRedirectPath(params.get('redirect'))
  return <Navigate to={redirectTo || ROUTES.home} replace />
}

function AuthRedirect() {
  const location = window.location
  const currentPath = location.pathname + location.search + location.hash
  if (
    currentPath === '/' || 
    currentPath.startsWith('/login') || 
    currentPath.startsWith('/register') || 
    currentPath.startsWith('/forgot-password') || 
    currentPath.startsWith('/reset-password')
  ) {
    return <Navigate to={ROUTES.login} replace />
  }
  return <Navigate to={`${ROUTES.login}?redirect=${encodeURIComponent(currentPath)}`} replace />
}

function ConnectedAppShell() {
  return (
    <ConnectionGate>
      <AppShell />
    </ConnectionGate>
  )
}

function App() {
  const user = useAuthStore((s) => s.user)
  const loggingOut = useAuthStore((s) => s.loggingOut)
  const logout = useAuthStore((s) => s.logout)
  const restoreSession = useAuthStore((s) => s.restoreSession)
  const sessionState = useAuthStore((s) => s.sessionState)
  const sessionError = useAuthStore((s) => s.sessionError)
  const loadFeatures = useFeatureStore((s) => s.loadFeatures)
  const features = useFeatureStore((s) => s.features)
  const featureError = useFeatureStore((s) => s.error)
  const restoring = sessionState === 'idle' || sessionState === 'loading'
  const authFailureHandledRef = useRef(false)
  const isDesktopApp = isTauri()
  const navigate = useNavigate()
  // React Router returns a new navigate function after each route change; the desktop deep-link
  // listeners read it through a ref so they are installed once for the app's lifetime.
  const navigateRef = useRef(navigate)
  useLayoutEffect(() => {
    navigateRef.current = navigate
  }, [navigate])
  const location = useLocation()
  const publicRoute = [
    ROUTES.landing, ROUTES.about, ROUTES.compare, ROUTES.login, ROUTES.register,
    ROUTES.forgotPassword, ROUTES.resetPassword, ROUTES.verifyEmail,
    ROUTES.terms, ROUTES.privacy, ROUTES.kvkk,
  ].some(path => path === location.pathname)

  // Apply the app theme only inside the app; public pages keep the default palette. Runs before paint.
  useLayoutEffect(() => {
    const applied = applyThemeForPath(location.pathname)
    window.dispatchEvent(new CustomEvent(THEME_CHANGED_EVENT, { detail: applied }))
  }, [location.pathname])

  useEffect(() => {
    void loadFeatures()
  }, [loadFeatures])

  useEffect(() => {
    if (sessionState === 'idle' && !loggingOut) void restoreSession()
  }, [sessionState, loggingOut, restoreSession])

  useEffect(() => {
    if (features) configureObservability(features.observability_enabled)
    else if (featureError) configureObservability(false)
  }, [featureError, features])

  useEffect(() => {
    if (!isDesktopApp) return
    void import('./desktopSettings')
      .then(({ bootstrapDesktopAutostartDefault }) => bootstrapDesktopAutostartDefault())
      .catch(() => {
        // UserBar still exposes the manual control if the OS startup registration fails.
      })
  }, [isDesktopApp])

  useEffect(() => {
    if (!isDesktopApp) return
    let dispose: (() => void) | null = null
    let cancelled = false
    void import('./linuxDesktopFocus').then(({ installLinuxDesktopKeyboardFocus }) => {
      if (!cancelled) dispose = installLinuxDesktopKeyboardFocus()
    })
    return () => {
      cancelled = true
      dispose?.()
    }
  }, [isDesktopApp])

  useEffect(() => {
    const clearExpiredSession = () => {
      if (authFailureHandledRef.current) return
      authFailureHandledRef.current = true
      rememberExpiredSession(window.location.pathname + window.location.search + window.location.hash)
      useSocketStore.getState().disconnect()
      useAppStore.getState().resetSessionState()
      useAuthStore.getState().clearSession()
    }

    setAuthFailureHandler(clearExpiredSession)
    return () => setAuthFailureHandler(null)
  }, [])

  useEffect(() => {
    if (user) {
      authFailureHandledRef.current = false
    }
  }, [user])

  useEffect(() => {
    if (restoring || user) return
    useSocketStore.getState().disconnect()
    useAppStore.getState().resetSessionState()
    clearLocalSessionData()
  }, [restoring, user])

  // Desktop: restore secure storage, then collect cold-start and runtime OAuth deep links.
  useEffect(() => {
    if (isDesktopApp) {
      let disposeDeepLinks: (() => void) | undefined
      let clearSignInCodeHandler: (() => void) | undefined
      let disposed = false
      const bootstrapDesktopSession = async () => {
        const oauth = await import('./desktopOAuth')
        if (disposed) return
        const handleDeepLinkUrl = oauth.createDesktopOAuthDeepLinkHandler({
          getCodeVerifier: getStoredDesktopOAuthVerifier,
          clearCodeVerifier: clearStoredDesktopOAuthVerifier,
          exchangeCode: authApi.exchangeDesktopOAuthCode,
          setAuth: async (authToken, authUser) => {
            await useAuthStore.getState().setAuth(authToken, authUser)
            useAppStore.getState().setActiveDmChannelId(null)
            setPersistedSocialView('friends')
          },
          navigate: (path) => navigateRef.current(path, { replace: true }),
          isAuthenticated: () => Boolean(useAuthStore.getState().user),
          onError: (error) => console.error('Desktop OAuth return failed:', error),
          onObservabilityEvent: reportObservabilityEvent,
        })
        oauth.setDesktopSignInCodeHandler(handleDeepLinkUrl)
        clearSignInCodeHandler = () => oauth.setDesktopSignInCodeHandler(null)

        const phase = useAuthStore.getState().sessionState
        if (phase === 'idle' || phase === 'loading') await restoreSession()
        if (disposed) return
        const [deepLink, event, core] = await Promise.all([
          import('@tauri-apps/plugin-deep-link'),
          import('@tauri-apps/api/event'),
          import('@tauri-apps/api/core'),
        ])
        const cleanup = await oauth.registerDesktopOAuthDeepLinks(
          {
            getCurrent: deepLink.getCurrent,
            getPending: () => core.invoke<string[]>('desktop_take_pending_deep_links'),
            onOpenUrl: deepLink.onOpenUrl,
            listenCustom: (handler) => event.listen<string>(
              'custom-deep-link',
              (received) => handler(received.payload),
            ),
          },
          handleDeepLinkUrl,
          (error) => {
            reportObservabilityEvent('desktop_oauth_setup_failed')
            console.error('Desktop deep-link setup failed:', error)
          },
        )
        if (disposed) cleanup()
        else disposeDeepLinks = cleanup
      }

      void bootstrapDesktopSession()
        .catch((error) => {
          reportObservabilityEvent('desktop_oauth_setup_failed')
          console.error('Desktop session bootstrap failed:', error)
        })

      return () => {
        disposed = true
        disposeDeepLinks?.()
        clearSignInCodeHandler?.()
      }
    }
  }, [isDesktopApp, restoreSession])

  // A remembered profile on / means the visitor is about to be sent into the app; show the
  // app's own layout rather than the landing page while the session is checked.
  if (restoring && (!publicRoute || (location.pathname === ROUTES.landing && user))) {
    return user ? <AppLoading /> : <GlobalLoading label={t('Loading…')} description={t('Please wait.')} />
  }

  if (sessionState === 'error' && (!publicRoute || isDesktopApp)) {
    return (
      <main className="legal-consent-page">
        <section className="legal-consent-panel" aria-labelledby="session-error-title">
          <h1 id="session-error-title">{t('Your session could not be checked')}</h1>
          <p>{sessionError && t(sessionError)}</p>
          <div className="legal-consent-actions">
            <button type="button" className="pw-button pw-button-primary" onClick={() => void restoreSession()}>{t('Try again')}</button>
            <button type="button" className="pw-button pw-button-ghost" onClick={logout}>{t('Log out')}</button>
          </div>
        </section>
      </main>
    )
  }

  if (!user || sessionState !== 'ready') {
    return (
      <Suspense fallback={<GlobalLoading label={t('Loading…')} description={t('Please wait.')} />}>
        <Routes>
          <Route path={ROUTES.landing} element={isDesktopApp ? <Navigate to={ROUTES.login} replace /> : <AboutPage />} />
          <Route path={ROUTES.about} element={<AboutPage />} />
          <Route path={ROUTES.compare} element={<ComparePage />} />
          <Route path={ROUTES.login} element={<LoginPage />} />
          <Route path={ROUTES.register} element={<RegisterPage />} />
          <Route path={ROUTES.forgotPassword} element={<ForgotPasswordPage />} />
          <Route path={ROUTES.resetPassword} element={<ResetPasswordPage />} />
          <Route path={ROUTES.verifyEmail} element={<VerifyEmailPage />} />
          <Route path={ROUTES.privacy} element={<LegalPage />} />
          <Route path={ROUTES.terms} element={<LegalPage />} />
          <Route path={ROUTES.kvkk} element={<LegalPage />} />
          <Route path={ROUTES.invite(':code')} element={<InvitePage />} />
          <Route path={ROUTES.home} element={<AuthRedirect />} />
          <Route path={`${ROUTES.home}/*`} element={<AuthRedirect />} />
          <Route path={ROUTES.servers} element={<AuthRedirect />} />
          <Route path={`${ROUTES.servers}/*`} element={<AuthRedirect />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
        <ToastViewport />
      </Suspense>
    )
  }

  return (
    <ErrorBoundary>
      <RnnoisePreloadOnInteraction />
      <Suspense fallback={<AppLoading />}>
        <Routes>
          <Route path={ROUTES.privacy} element={<LegalPage />} />
          <Route path={ROUTES.terms} element={<LegalPage />} />
          <Route path={ROUTES.kvkk} element={<LegalPage />} />
          <Route path={ROUTES.about} element={<AboutPage />} />
          <Route path={ROUTES.compare} element={<ComparePage />} />
          <Route element={<LegalConsentBoundary />}>
            <Route path={ROUTES.landing} element={<Navigate to={ROUTES.home} replace />} />
            <Route element={<ConnectedAppShell />}>
              {/* UnifiedLayout wraps /social, /social/dm and /servers so it doesn't unmount on switch */}
              <Route element={<UnifiedLayout />}>
                <Route path={ROUTES.home} element={null} />
                <Route path={ROUTES.dm} element={null} />
                <Route path={ROUTES.servers} element={null} />
                {/* /servers/<server>/<channel>[/<message>]: read by useConversationUrl */}
                <Route path={`${ROUTES.servers}/*`} element={null} />
              </Route>
              <Route path={`${ROUTES.dm}/:userId`} element={<RedirectDmToSocial />} />
            </Route>
            <Route path={ROUTES.login} element={<RedirectAuthenticatedAuthPage />} />
            <Route path={ROUTES.register} element={<RedirectAuthenticatedAuthPage />} />
            <Route path={ROUTES.verifyEmail} element={<VerifyEmailPage />} />
            <Route path={ROUTES.invite(':code')} element={<InvitePage />} />
            <Route path={ROUTES.forgotPassword} element={<Navigate to={ROUTES.home} replace />} />
            <Route path={ROUTES.resetPassword} element={<Navigate to={ROUTES.home} replace />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </Suspense>
      <ToastViewport />
    </ErrorBoundary>
  )
}

/** Preload RNNoise worklet on first user interaction to shorten first voice join. */
function RnnoisePreloadOnInteraction() {
  const done = useRef(false)
  useEffect(() => {
    if (done.current) return
    const run = () => {
      if (done.current) return
      done.current = true
      void import('./webrtc/rnnoise')
        .then(({ preloadRnnoiseWorklet }) => preloadRnnoiseWorklet())
        .catch(() => {})
      document.removeEventListener('click', run)
      document.removeEventListener('keydown', run)
    }
    document.addEventListener('click', run, { once: true, capture: true })
    document.addEventListener('keydown', run, { once: true, capture: true })
    return () => {
      document.removeEventListener('click', run)
      document.removeEventListener('keydown', run)
    }
  }, [])
  return null
}

export default App
