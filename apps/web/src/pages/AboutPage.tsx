import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { ArrowRight, Code2, Download, Globe2, MonitorUp, Server, ShieldCheck } from 'lucide-react'
import type { LatestReleaseResponse } from '../api'
// Imported directly so the About page's API call stays out of the startup bundle.
import { releaseApi } from '../api/releases'
import { detectDesktopPlatform, DESKTOP_PLATFORM_LABELS, type DesktopPlatform } from '../desktopPlatform'
import { ROUTES } from '../routes'
import { useAuthStore } from '../stores/auth'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { PUBLIC_SITE_COMPACT_QUERY } from '../layout'
import productPreviewUrl from '../assets/voxpery.png?url'
import { DEPLOY_URL, PublicSiteFooter, PublicSiteHeader, RELEASE_URL, REPO_URL } from './PublicSiteChrome'
import { usePublicPageMetadata } from './publicPageMetadata'
import '../styles/about.css'

function formatReleaseDate(value: string | undefined): string | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

export default function AboutPage() {
  usePublicPageMetadata(
    '/',
    "Voxpery | Your group's own voice and chat server",
    'Voice channels, screen sharing and chat for friend groups and small communities. Open source: use voxpery.com for free or run it on your own server with a few commands. A Discord alternative you control.',
  )
  const isAuthenticated = useAuthStore((state) => Boolean(state.user))
  const isCompact = useMediaQuery(PUBLIC_SITE_COMPACT_QUERY)
  const platform = useMemo(() => detectDesktopPlatform(), [])
  const [releaseTag, setReleaseTag] = useState<string | null>(null)
  const [releaseDate, setReleaseDate] = useState<string | null>(null)
  const [releaseUrl, setReleaseUrl] = useState(RELEASE_URL)
  const [downloads, setDownloads] = useState<Partial<Record<DesktopPlatform, string>>>({})

  useEffect(() => {
    let cancelled = false

    async function loadLatestRelease() {
      try {
        const data: LatestReleaseResponse = await releaseApi.getLatest()
        if (cancelled) return
        setReleaseTag(data.tag ?? null)
        setReleaseDate(formatReleaseDate(data.published_at ?? undefined))
        setReleaseUrl(data.html_url || RELEASE_URL)
        setDownloads({
          windows: data.downloads.windows,
          macos: data.downloads.macos,
          linux: data.downloads.linux,
        })
      } catch {
        // Keep static release link fallback when the release API is unavailable.
      }
    }

    void loadLatestRelease()
    return () => {
      cancelled = true
    }
  }, [])

  const detectedDownload = platform !== 'unknown' ? downloads[platform] : null
  const primaryDownloadUrl = detectedDownload ?? releaseUrl
  const primaryDownloadLabel = platform === 'unknown' ? 'Download desktop app' : `Download for ${DESKTOP_PLATFORM_LABELS[platform]}`
  const appEntryRoute = isAuthenticated ? ROUTES.home : ROUTES.register
  const appEntryLabel = isAuthenticated ? 'Open Voxpery' : 'Use Voxpery in browser'
  const releaseMeta = [releaseTag, releaseDate].filter(Boolean).join(' - ')

  return (
    <div className="about-page about-page--landing">
      <PublicSiteHeader releaseUrl={releaseUrl} page="about" />

      <main className="about-main">
        <section className="about-hero">
          <div className="about-hero-copy">
            <p className="about-kicker">Free and open source</p>
            <h1>Voxpery</h1>
            <p className="about-subtitle">
              Voice, chat and screen sharing for your friend group, on a server you own.
              It installs with a few commands and runs on a small server with 1 GB of memory, or try it here first with nothing to set up.
            </p>
          </div>

          <section className="about-center-actions" aria-label="Primary actions">
            <div className="about-center-actions-row">
              <Link to={appEntryRoute} className="about-cta about-cta--primary">
                <Globe2 size={20} />
                <span>{appEntryLabel}</span>
              </Link>
              {!isCompact && <a href={primaryDownloadUrl} target="_blank" rel="noreferrer" className="about-cta about-cta--secondary about-cta--download">
                <Download size={20} />
                <span>{primaryDownloadLabel}</span>
              </a>}
            </div>
            <div className="about-secondary-actions">
            <a href={DEPLOY_URL} target="_blank" rel="noreferrer" className="about-self-host-link">
              <Server size={16} />
              <span>Self-host with Docker</span>
            </a>
            {!isCompact && <p className="about-release-meta about-release-meta--center">
              <ShieldCheck size={16} />
              <span>{releaseMeta ? `Latest release: ${releaseMeta}` : 'Latest release available on GitHub'}</span>
            </p>}
            {isCompact && <p className="about-mobile-note">Your group's voice and chat, right in the browser. No download needed.</p>}
            </div>
          </section>

          <div className="about-product-previews" aria-label="Voxpery app preview">
            <figure className="about-product-preview about-product-preview--desktop">
              <img src={productPreviewUrl} alt="Voxpery voice channel interface" width={1920} height={1080} />
            </figure>
          </div>

        </section>

        <section className="about-reasons" aria-label="Why Voxpery">
          <article>
            <span className="about-reason-icon" aria-hidden="true"><Server size={20} /></span>
            <h2>A server you own</h2>
            <p>Your messages and calls stay on a machine you choose. A few commands set it up.</p>
            <a href={DEPLOY_URL} target="_blank" rel="noreferrer">Self-host guide <ArrowRight size={15} aria-hidden="true" /></a>
          </article>
          <article>
            <span className="about-reason-icon" aria-hidden="true"><Code2 size={20} /></span>
            <h2>Open source</h2>
            <p>Read the code, change it, or help build it. Nothing is hidden.</p>
            <a href={REPO_URL} target="_blank" rel="noreferrer">See the source <ArrowRight size={15} aria-hidden="true" /></a>
          </article>
          <article>
            <span className="about-reason-icon" aria-hidden="true"><MonitorUp size={20} /></span>
            <h2>Free 1080p60 sharing</h2>
            <p>Show games and videos smoothly. There are no ads and no paid tier.</p>
            <Link to={ROUTES.compare}>Compare with Discord <ArrowRight size={15} aria-hidden="true" /></Link>
          </article>
        </section>

        <section className="about-steps" aria-labelledby="about-steps-title">
          <h2 id="about-steps-title">Start in three steps</h2>
          <ol>
            <li>
              <h3>Create an account</h3>
              <p>In the browser, with nothing to install.</p>
            </li>
            <li>
              <h3>Make a server</h3>
              <p>Add text and voice channels for your group.</p>
            </li>
            <li>
              <h3>Send the link</h3>
              <p>Friends can join from the browser.</p>
            </li>
          </ol>
        </section>
      </main>

      <PublicSiteFooter />
    </div>
  )
}
