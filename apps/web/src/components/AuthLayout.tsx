import type { ReactNode } from 'react'
import productPreviewUrl from '../assets/voxpery.png?url'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { t } from '../i18n'

/**
 * The sign-in and sign-up pages: the form, and beside it what Voxpery looks like when the window is
 * at least `introFrom` pixels wide. Narrower windows never download the picture.
 */
export default function AuthLayout({ introFrom, children }: { introFrom: number; children: ReactNode }) {
  const withIntro = useMediaQuery(`(min-width: ${introFrom}px)`)
  return (
    <main className="auth-page">
      {/* One tree for both widths, so a resize keeps what was typed. */}
      <div className={withIntro ? 'auth-split' : 'auth-single'}>
        {children}
        {withIntro && (
          <div className="auth-intro">
            {/* The box keeps the picture's shape: the form neither waits for it nor moves when it arrives. */}
            <img src={productPreviewUrl} alt="" width={1600} height={900} decoding="async" fetchPriority="low" />
            <p className="auth-intro__title">{t('Voice, chat and screen sharing for your group')}</p>
            <p>{t('Open source, and you can run it on your own server.')}</p>
          </div>
        )}
      </div>
    </main>
  )
}
