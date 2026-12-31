import { t } from '../i18n'
import { tRich } from '../i18nRich'
import type { ReactNode } from 'react'
import type { LegalConsentStatus } from '../api/contracts'
import { legalDocumentHref } from '../legal'
import { resolveInviteBaseUrl } from '../inviteLinks'
import { openExternalUrl } from '../openExternalUrl'
import { isTauri } from '../secureStorage'

interface Props {
  documents?: LegalConsentStatus | null
  terms: boolean
  privacy: boolean
  onTerms: (checked: boolean) => void
  onPrivacy: (checked: boolean) => void
  disabled?: boolean
}

export function DocumentLink({ href, children }: { href: string, children: ReactNode }) {
  // The desktop window must not leave the app, and its own address opens nowhere else: a page of
  // this app is read on the website of the active server.
  const desktopUrl = isTauri() ? new URL(href, resolveInviteBaseUrl()).href : null
  return <a
    href={desktopUrl ?? href}
    target="_blank"
    rel="noreferrer"
    onClick={desktopUrl ? (event) => { event.preventDefault(); void openExternalUrl(desktopUrl) } : undefined}
  >{children}</a>
}

export default function LegalAcknowledgements({ documents, terms, privacy, onTerms, onPrivacy, disabled }: Props) {
  return (
    <div className="auth-legal-confirmations">
      <label className="auth-legal-check">
        <input type="checkbox" checked={terms} onChange={(event) => onTerms(event.target.checked)} disabled={disabled} />
        <span>{tRich('I accept the {{terms}}.', { terms: <DocumentLink href={legalDocumentHref(documents, 'terms')}>{t('Terms of Service')}</DocumentLink> })}</span>
      </label>
      <label className="auth-legal-check">
        <input type="checkbox" checked={privacy} onChange={(event) => onPrivacy(event.target.checked)} disabled={disabled} />
        <span>{tRich('I have read the {{privacy}} and {{kvkk}}.', {
          privacy: <DocumentLink href={legalDocumentHref(documents, 'privacy')}>{t('Privacy Notice')}</DocumentLink>,
          kvkk: <DocumentLink href={legalDocumentHref(documents, 'kvkk')}>{t('KVKK Aydınlatma Metni')}</DocumentLink>,
        })}</span>
      </label>
    </div>
  )
}
