import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LegalConsentStatus } from '../api/contracts'
import { openExternalUrl } from '../openExternalUrl'
import { isTauri } from '../secureStorage'
import LegalAcknowledgements from './LegalAcknowledgements'

vi.mock('../openExternalUrl', () => ({ openExternalUrl: vi.fn().mockResolvedValue(undefined) }))
vi.mock('../secureStorage', async importOriginal => ({
  ...await importOriginal<typeof import('../secureStorage')>(),
  isTauri: vi.fn(() => false),
}))

const documents: LegalConsentStatus = {
  required: true,
  current_terms_version: 'own-1',
  current_privacy_notice_version: 'own-1',
  current_kvkk_notice_version: 'own-1',
  operator: 'self_hosted',
  terms_url: 'https://chat.example.org/terms',
  privacy_url: null,
}

function renderLinks(status?: LegalConsentStatus) {
  render(<LegalAcknowledgements documents={status} terms={false} privacy={false} onTerms={() => {}} onPrivacy={() => {}} />)
}

describe('legal acknowledgement links', () => {
  it('opens the legal pages of this app by default', () => {
    renderLinks()
    expect(screen.getByRole('link', { name: 'Terms of Service' })).toHaveAttribute('href', '/terms')
    expect(screen.getByRole('link', { name: 'Privacy Notice' })).toHaveAttribute('href', '/privacy')
  })

  it('keeps the legal page of this app for an address that is not a web address', () => {
    renderLinks({ ...documents, terms_url: 'javascript:alert(1)' })
    expect(screen.getByRole('link', { name: 'Terms of Service' })).toHaveAttribute('href', '/terms')
  })

  it('opens the documents a self-hosted operator published', () => {
    renderLinks(documents)
    expect(screen.getByRole('link', { name: 'Terms of Service' }))
      .toHaveAttribute('href', 'https://chat.example.org/terms')
    expect(screen.getByRole('link', { name: 'Privacy Notice' })).toHaveAttribute('href', '/privacy')
  })

  describe('in the desktop app', () => {
    afterEach(() => {
      vi.mocked(isTauri).mockReturnValue(false)
      vi.mocked(openExternalUrl).mockClear()
      delete window.__VOXPERY_DESKTOP_SERVER__
      vi.unstubAllEnvs()
    })

    function openedBy(name: string) {
      const link = screen.getByRole('link', { name })
      expect(fireEvent.click(link)).toBe(false)
      expect(vi.mocked(openExternalUrl).mock.lastCall).toEqual([link.getAttribute('href')])
      return link.getAttribute('href')
    }

    it('opens the pages of the website in the browser, never the address of the app window', () => {
      vi.mocked(isTauri).mockReturnValue(true)
      vi.stubEnv('VITE_API_URL', 'https://api.voxpery.com')
      renderLinks()
      expect(openedBy('Terms of Service')).toBe('https://voxpery.com/terms')
      expect(openedBy('Privacy Notice')).toBe('https://voxpery.com/privacy')
      expect(openedBy('KVKK Aydınlatma Metni')).toBe('https://voxpery.com/kvkk')
    })

    it('opens the documents and pages of the server the app is connected to', () => {
      vi.mocked(isTauri).mockReturnValue(true)
      window.__VOXPERY_DESKTOP_SERVER__ = { apiBase: 'https://chat.example.org' }
      renderLinks({ ...documents, terms_url: 'https://legal.example.org/terms' })
      expect(openedBy('Terms of Service')).toBe('https://legal.example.org/terms')
      expect(openedBy('Privacy Notice')).toBe('https://chat.example.org/privacy')
    })
  })
})
