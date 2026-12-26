import { useEffect } from 'react'

const SITE_URL = 'https://voxpery.com'
const DEFAULT_TITLE = "Voxpery | Your group's own voice and chat server"
const DEFAULT_DESCRIPTION = 'Voice channels, screen sharing and chat for friend groups and small communities. Open source: use voxpery.com for free or run it on your own server with a few commands. A Discord alternative you control.'
const DEFAULT_PROMO_DESCRIPTION = 'Voice, chat and screen sharing for your friend group, on a server you own. Try it free on voxpery.com or self-host it with Docker.'
const DEFAULT_TAG_VALUES = [
  DEFAULT_DESCRIPTION,
  `${SITE_URL}/`,
  "Voxpery - Your group's own voice and chat server",
  DEFAULT_PROMO_DESCRIPTION,
  `${SITE_URL}/`,
  "Voxpery - Your group's own voice and chat server",
  DEFAULT_PROMO_DESCRIPTION,
]

/** Marks a page as not for search results (the 404 page, which nginx serves with status 200). */
export function useNoIndex() {
  useEffect(() => {
    const robots = document.querySelector('meta[name="robots"]')
    const previous = robots?.getAttribute('content') ?? null
    robots?.setAttribute('content', 'noindex')
    return () => {
      if (robots && previous !== null) robots.setAttribute('content', previous)
    }
  }, [])
}

/** Sets the tab title of a page that has no public metadata of its own (sign-in, 404). */
export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = title
    return () => {
      document.title = DEFAULT_TITLE
    }
  }, [title])
}

export function usePublicPageMetadata(
  path: '/' | '/compare' | '/terms' | '/privacy' | '/kvkk',
  title: string,
  description: string,
) {
  useEffect(() => {
    const tags: Array<[Element | null, string]> = [
      [document.querySelector('meta[name="description"]'), description],
      [document.querySelector('link[rel="canonical"]'), `${SITE_URL}${path}`],
      [document.querySelector('meta[property="og:title"]'), title],
      [document.querySelector('meta[property="og:description"]'), description],
      [document.querySelector('meta[property="og:url"]'), `${SITE_URL}${path}`],
      [document.querySelector('meta[name="twitter:title"]'), title],
      [document.querySelector('meta[name="twitter:description"]'), description],
    ]
    document.title = title
    tags.forEach(([tag, value]) => tag?.setAttribute(tag.tagName === 'LINK' ? 'href' : 'content', value))

    return () => {
      document.title = DEFAULT_TITLE
      tags.forEach(([tag], index) => {
        tag?.setAttribute(tag.tagName === 'LINK' ? 'href' : 'content', DEFAULT_TAG_VALUES[index])
      })
    }
  }, [path, title, description])
}
