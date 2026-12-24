import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import LinkPreviewCards from './LinkPreviewCards'
import LinkPreviewSetting from './LinkPreviewSetting'
import { LINK_PREVIEWS_STORAGE_KEY, linkPreviewsForSending, useLinkPreviewPreference } from '../linkPreviewPreference'
import { useFeatureStore } from '../stores/features'
import type { SystemFeatures } from '../api/contracts'

const hike = {
  url: 'https://trails.example/north-loop',
  host: 'trails.example',
  title: 'North Loop',
  description: 'A day hike',
  image_url: 'https://trails.example/cover.jpg',
}

beforeEach(() => {
  useLinkPreviewPreference.getState().setShowLinkPreviews(true)
  useFeatureStore.setState({ features: { link_previews_enabled: true } as SystemFeatures })
})

describe('LinkPreviewCards', () => {
  it('opens the page through the given handler and never loads the picture from its own site', () => {
    const onOpen = vi.fn()
    const { container } = render(<LinkPreviewCards previews={[hike]} onOpen={onOpen} />)
    const card = screen.getByRole('link', { name: /trails\.example.*North Loop.*A day hike/ })
    fireEvent.click(card)
    expect(onOpen).toHaveBeenCalledWith(hike.url, card)
    expect(container.querySelector('img')!.src).toContain('/api/images/remote?url=')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('drops a picture that does not load', () => {
    const { container } = render(<LinkPreviewCards previews={[hike]} onOpen={vi.fn()} />)
    fireEvent.error(container.querySelector('img')!)
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByText('North Loop')).toBeTruthy()
  })

  it('lets the author remove the cards', () => {
    const onRemove = vi.fn()
    render(<LinkPreviewCards previews={[hike]} onOpen={vi.fn()} onRemove={onRemove} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove link previews' }))
    expect(onRemove).toHaveBeenCalledOnce()
  })
})

describe('LinkPreviewSetting', () => {
  it('hides the cards and asks for none with sent messages when turned off', () => {
    render(<><LinkPreviewSetting /><LinkPreviewCards previews={[hike]} onOpen={vi.fn()} /></>)
    expect(linkPreviewsForSending()).toBeUndefined()
    fireEvent.click(screen.getByRole('button', { name: 'Link previews' }))
    expect(screen.queryByRole('link')).toBeNull()
    expect(linkPreviewsForSending()).toBe(false)
    expect(localStorage.getItem(LINK_PREVIEWS_STORAGE_KEY)).toBe('0')
  })

  it('is left out when the server makes no cards', () => {
    useFeatureStore.setState({ features: {} as SystemFeatures })
    const { container } = render(<LinkPreviewSetting />)
    expect(container.childElementCount).toBe(0)
  })
})
