import { t } from '../i18n'
import { Clock3, Images, LoaderCircle, Search, Smile, Star, Sticker, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  dedupeEmojiOptions,
  EMOJI_REACTION_OPTIONS,
  filterGifOptions,
  filterStickerOptions,
  type EmojiOption,
  type GifOption,
  type StickerOption,
} from '../emoji'
import { searchEmojiOptions, useEmojiCatalog } from '../emojiCatalog'
import {
  getFavoriteGifs,
  getFavoriteStickers,
  getRecentEmojis,
  getRecentGifs,
  getRecentStickers,
  recordRecentEmoji,
  recordRecentGif,
  recordRecentSticker,
  toggleFavoriteGif,
  toggleFavoriteSticker,
} from '../expressionPreferences'
import { fetchGiphyGifs, isGiphyConfigured } from '../giphy'
import InlineMediaImage from './InlineMediaImage'

type PickerMode = 'emoji' | 'gif' | 'sticker'

const EMOJI_RENDER_STEP = 240
type GifView = 'browse' | 'recent' | 'favorites'
type StickerView = 'browse' | 'recent' | 'favorites'

type EmojiPickerProps = {
  onSelect: (emoji: string) => void
  compact?: boolean
  reactionMode?: boolean
  initialMode?: PickerMode
  autoFocus?: boolean
  onModeChange?: (mode: PickerMode) => void
  onClose?: () => void
}

function navigateTabs(event: KeyboardEvent<HTMLDivElement>) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
  const index = tabs.indexOf(event.target as HTMLButtonElement)
  if (index < 0) return
  event.preventDefault()
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
    : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
  tabs[next]?.focus()
  tabs[next]?.click()
}

function mediaMatchesQuery(entry: GifOption | StickerOption, query: string): boolean {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return true
  return entry.label.toLowerCase().includes(normalized)
    || entry.keywords.some((keyword) => keyword.toLowerCase().includes(normalized))
}

export default function EmojiPicker({
  onSelect,
  compact = false,
  reactionMode = false,
  initialMode = 'emoji',
  autoFocus = false,
  onModeChange,
  onClose,
}: EmojiPickerProps) {
  const pickerId = useId()
  const searchRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [activeCategory, setActiveCategory] = useState<string>('all')
  const [mode, setMode] = useState<PickerMode>(initialMode)
  const [gifView, setGifView] = useState<GifView>('browse')
  const [stickerView, setStickerView] = useState<StickerView>('browse')
  const [recentEmojis, setRecentEmojis] = useState(() => getRecentEmojis())
  const [recentGifs, setRecentGifs] = useState(() => getRecentGifs())
  const [recentStickers, setRecentStickers] = useState(() => getRecentStickers())
  const [favoriteGifs, setFavoriteGifs] = useState(() => getFavoriteGifs())
  const [favoriteStickers, setFavoriteStickers] = useState(() => getFavoriteStickers())
  const [remoteGifs, setRemoteGifs] = useState<GifOption[]>([])
  const [remoteOffset, setRemoteOffset] = useState(0)
  const [remoteHasMore, setRemoteHasMore] = useState(false)
  const [remoteLoading, setRemoteLoading] = useState(false)
  const [remoteError, setRemoteError] = useState(false)
  const giphyConfigured = isGiphyConfigured()

  useEffect(() => {
    if (reactionMode) return
    setMode(initialMode)
    setQuery('')
    setActiveCategory('all')
    setGifView('browse')
    setStickerView('browse')
  }, [initialMode, reactionMode])

  useEffect(() => {
    if (reactionMode || mode !== 'gif' || !giphyConfigured || (gifView !== 'browse' && !query.trim())) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setRemoteLoading(true)
      setRemoteError(false)
      void fetchGiphyGifs(query, 0, controller.signal)
        .then((page) => {
          setRemoteGifs(page.options)
          setRemoteOffset(page.options.length)
          setRemoteHasMore(page.hasMore)
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'AbortError') return
          setRemoteError(true)
          setRemoteGifs([])
          setRemoteHasMore(false)
        })
        .finally(() => {
          if (!controller.signal.aborted) setRemoteLoading(false)
        })
    }, query.trim() ? 250 : 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [gifView, giphyConfigured, mode, query, reactionMode])

  // The full list loads when a picker first opens; until then the quick reactions are shown.
  const catalog = useEmojiCatalog()
  const categories = useMemo(() => catalog?.categories ?? [], [catalog])
  const allEmojiOptions = useMemo(() => catalog?.all ?? EMOJI_REACTION_OPTIONS, [catalog])

  const recentEmojiOptions = useMemo(() => {
    const byEmoji = new Map([...EMOJI_REACTION_OPTIONS, ...allEmojiOptions].map((entry) => [entry.emoji, entry]))
    return recentEmojis.map((emoji) => byEmoji.get(emoji) ?? { emoji, label: emoji, keywords: [] })
  }, [allEmojiOptions, recentEmojis])

  const visibleOptions = useMemo(() => {
    if (!reactionMode && mode !== 'emoji') return []
    if (activeCategory === 'recent' && !query.trim()) return recentEmojiOptions
    if (reactionMode && !query.trim() && activeCategory === 'all') return dedupeEmojiOptions([...EMOJI_REACTION_OPTIONS, ...allEmojiOptions])
    // A search looks through every emoji, whichever tab is open.
    const source = query.trim() || activeCategory === 'all' || activeCategory === 'recent'
      ? allEmojiOptions
      : categories.find((category) => category.id === activeCategory)?.emojis ?? []
    return searchEmojiOptions(source, query)
  }, [activeCategory, allEmojiOptions, categories, mode, query, reactionMode, recentEmojiOptions])

  // The full list is long: the grid draws a first screenful and more as it is scrolled.
  const [emojiRenderLimit, setEmojiRenderLimit] = useState(EMOJI_RENDER_STEP)
  useEffect(() => { setEmojiRenderLimit(EMOJI_RENDER_STEP) }, [visibleOptions])
  const renderedOptions = visibleOptions.length > emojiRenderLimit ? visibleOptions.slice(0, emojiRenderLimit) : visibleOptions
  const showMoreEmojiOnScroll = (element: HTMLElement) => {
    if (emojiRenderLimit >= visibleOptions.length) return
    if (element.scrollTop + element.clientHeight >= element.scrollHeight - 160) {
      setEmojiRenderLimit((limit) => limit + EMOJI_RENDER_STEP)
    }
  }

  const visibleGifs = useMemo(() => {
    if (reactionMode || mode !== 'gif') return []
    if (query.trim()) return giphyConfigured && !remoteError ? remoteGifs : filterGifOptions(query)
    if (gifView === 'favorites') return favoriteGifs
    if (gifView === 'recent') return recentGifs
    return giphyConfigured && !remoteError ? remoteGifs : filterGifOptions('')
  }, [favoriteGifs, gifView, giphyConfigured, mode, query, reactionMode, recentGifs, remoteError, remoteGifs])

  const visibleStickers = useMemo(() => {
    if (reactionMode || mode !== 'sticker') return []
    const source = !query.trim() && stickerView === 'favorites'
      ? favoriteStickers
      : stickerView === 'recent' && !query.trim()
        ? recentStickers
        : filterStickerOptions(query)
    return query.trim() ? source.filter((entry) => mediaMatchesQuery(entry, query)) : source
  }, [favoriteStickers, mode, query, reactionMode, recentStickers, stickerView])

  const favoriteUrls = useMemo(() => new Set(favoriteGifs.map((entry) => entry.url)), [favoriteGifs])
  const favoriteStickerUrls = useMemo(
    () => new Set(favoriteStickers.map((entry) => entry.imageUrl)),
    [favoriteStickers],
  )
  const gifColumns = useMemo(() => {
    const columns: GifOption[][] = [[], []]
    const columnWeights = [0, 0]
    visibleGifs.forEach((entry) => {
      const columnIndex = columnWeights[0] <= columnWeights[1] ? 0 : 1
      const width = entry.width && entry.width > 0 ? entry.width : 1
      const height = entry.height && entry.height > 0 ? entry.height : width
      columns[columnIndex].push(entry)
      columnWeights[columnIndex] += Math.min(2.4, Math.max(0.55, height / width)) + 0.05
    })
    return columns
  }, [visibleGifs])

  const selectEmoji = (entry: EmojiOption) => {
    setRecentEmojis(recordRecentEmoji(entry.emoji))
    onSelect(entry.emoji)
  }

  const selectGif = (entry: GifOption) => {
    setRecentGifs(recordRecentGif(entry))
    onSelect(`![gif](${entry.url})`)
  }

  const selectSticker = (entry: StickerOption) => {
    setRecentStickers(recordRecentSticker(entry))
    onSelect(`![sticker](${entry.imageUrl})`)
  }

  const loadMoreGifs = () => {
    if (!giphyConfigured || remoteLoading || !remoteHasMore) return
    const controller = new AbortController()
    setRemoteLoading(true)
    void fetchGiphyGifs(query, remoteOffset, controller.signal)
      .then((page) => {
        setRemoteGifs((current) => {
          const knownUrls = new Set(current.map((entry) => entry.url))
          return [...current, ...page.options.filter((entry) => !knownUrls.has(entry.url))]
        })
        setRemoteOffset((current) => current + page.options.length)
        setRemoteHasMore(page.hasMore)
      })
      .catch(() => setRemoteHasMore(false))
      .finally(() => setRemoteLoading(false))
  }

  const searchPlaceholder = reactionMode
    ? t('Search reactions')
    : mode === 'gif'
      ? giphyConfigured ? t('Search GIPHY') : t('Search GIFs')
      : mode === 'sticker'
        ? t('Search stickers')
        : t('Search emoji')

  return (
    <div className={`chat-emoji-picker${compact ? ' compact' : ''}`}>
      {!reactionMode && (
        <div className="chat-expression-header">
          <div className="chat-emoji-mode-tabs" role="tablist" aria-label={t('Expression types')} onKeyDown={navigateTabs}>
            {(['emoji', 'gif', 'sticker'] as PickerMode[]).map((entryMode) => (
              <button
                key={entryMode}
                type="button"
                role="tab"
                aria-selected={mode === entryMode}
                id={`${pickerId}-${entryMode}`}
                aria-controls={`${pickerId}-content`}
                tabIndex={mode === entryMode ? 0 : -1}
                className={`chat-emoji-mode-tab${mode === entryMode ? ' active' : ''}`}
                onClick={() => {
                  setMode(entryMode)
                  onModeChange?.(entryMode)
                  setQuery('')
                }}
              >
                {entryMode === 'emoji' && <Smile size={16} aria-hidden="true" />}
                {entryMode === 'gif' && <Images size={16} aria-hidden="true" />}
                {entryMode === 'sticker' && <Sticker size={16} aria-hidden="true" />}
                <span>{entryMode === 'gif' ? 'GIF' : `${entryMode[0].toUpperCase()}${entryMode.slice(1)}`}</span>
              </button>
            ))}
          </div>
          {onClose && <button type="button" className="chat-expression-icon-button" aria-label={t('Close expression picker')} title={t('Close')} onClick={onClose}><X size={16} /></button>}
        </div>
      )}
      <div className="chat-emoji-search">
        <Search size={16} aria-hidden="true" />
        <input
          ref={searchRef}
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
          autoComplete="off"
          autoFocus={autoFocus}
        />
        {query && <button type="button" className="chat-expression-icon-button" aria-label={t('Clear search')} title={t('Clear search')} onClick={() => {
          setQuery('')
          searchRef.current?.focus()
        }}><X size={14} /></button>}
      </div>
      <div className="chat-emoji-content" id={`${pickerId}-content`} role={reactionMode ? undefined : 'tabpanel'} aria-labelledby={reactionMode ? undefined : `${pickerId}-${mode}`}>
        {(reactionMode || mode === 'emoji') && (
          <>
            <div className="chat-emoji-tabs" role="group" aria-label={t('Emoji categories')}>
              <button
                type="button"
                className={`chat-emoji-tab${activeCategory === 'recent' ? ' active' : ''}`}
                onClick={() => setActiveCategory('recent')}
                title={recentEmojiOptions.length > 0 ? t('Recently used') : t('No recently used emoji')}
                aria-label={t('Recently used')}
                aria-pressed={activeCategory === 'recent'}
                disabled={recentEmojiOptions.length === 0}
              >
                <Clock3 size={13} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={`chat-emoji-tab${activeCategory === 'all' ? ' active' : ''}`}
                onClick={() => setActiveCategory('all')}
                title={t('All')}
                aria-label={t('All')}
                aria-pressed={activeCategory === 'all'}
              >
                <span aria-hidden="true">#</span>
              </button>
              {categories.map((category) => (
                <button
                  key={category.id}
                  type="button"
                  className={`chat-emoji-tab${activeCategory === category.id ? ' active' : ''}`}
                  onClick={() => setActiveCategory(category.id)}
                  title={category.label}
                  aria-label={category.label}
                  aria-pressed={activeCategory === category.id}
                >
                  <span aria-hidden="true">{category.icon}</span>
                </button>
              ))}
            </div>
            <div className="chat-expression-section-label">{query.trim() ? t('Search results') : activeCategory === 'recent' ? t('Recently used') : categories.find(category => category.id === activeCategory)?.label ?? t('All emoji')}</div>
            <div className="chat-emoji-grid" onScroll={(event) => showMoreEmojiOnScroll(event.currentTarget)}>
              {renderedOptions.map((entry) => (
                <button
                  key={`${entry.emoji}-${entry.label}`}
                  type="button"
                  className="chat-emoji-item"
                  onClick={() => selectEmoji(entry)}
                  title={entry.label}
                  aria-label={entry.label}
                >
                  {entry.emoji}
                </button>
              ))}
            </div>
            {visibleOptions.length === 0 && <div className="chat-emoji-empty">{t('No emoji found.')}</div>}
          </>
        )}
        {!reactionMode && mode === 'gif' && (
          <>
            {!query.trim() && (
              <div className="chat-expression-filter-tabs" role="group" aria-label={t('GIF collections')}>
                <button type="button" aria-pressed={gifView === 'browse'} className={gifView === 'browse' ? 'active' : ''} onClick={() => setGifView('browse')}><Images size={14} aria-hidden="true" />{t('Browse')}</button>
                <button type="button" aria-pressed={gifView === 'recent'} className={gifView === 'recent' ? 'active' : ''} onClick={() => setGifView('recent')} disabled={recentGifs.length === 0}><Clock3 size={14} aria-hidden="true" />{t('Recent')}</button>
                <button type="button" aria-pressed={gifView === 'favorites'} className={gifView === 'favorites' ? 'active' : ''} onClick={() => setGifView('favorites')}><Star size={14} aria-hidden="true" />{t('Favorites')}</button>
              </div>
            )}
            <div className="chat-gif-grid">
              {gifColumns.map((column, columnIndex) => (
                <div key={columnIndex} className="chat-gif-column">
                  {column.map((entry) => {
                    const favorite = favoriteUrls.has(entry.url)
                    return (
                      <div key={`${entry.id}-${entry.url}`} className="chat-gif-card">
                        <button
                          type="button"
                          className="chat-gif-item"
                          onClick={() => selectGif(entry)}
                          title={entry.label}
                          aria-label={t('Send {{label}}', { label: entry.label })}
                          style={{ aspectRatio: `${entry.width || 320} / ${entry.height || 180}` }}
                        >
                          <InlineMediaImage src={entry.previewUrl ?? entry.url} alt={entry.label} loading="lazy" />
                        </button>
                        <button
                          type="button"
                          className={`chat-media-favorite${favorite ? ' active' : ''}`}
                          onClick={() => setFavoriteGifs(toggleFavoriteGif(entry))}
                          title={favorite ? t('Remove from favorites') : t('Add to favorites')}
                          aria-label={favorite ? t('Remove {{label}} from favorites', { label: entry.label }) : t('Add {{label}} to favorites', { label: entry.label })}
                          aria-pressed={favorite}
                        >
                          <Star size={14} fill={favorite ? 'currentColor' : 'none'} />
                        </button>
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>
            {remoteLoading && visibleGifs.length === 0 && (
              <div className="chat-expression-loading"><LoaderCircle size={16} className="spin" />{' '}{t('Loading GIFs...')}</div>
            )}
            {!remoteLoading && visibleGifs.length === 0 && (
              <div className="chat-emoji-empty">
                {gifView === 'favorites' ? t('Favorite GIFs appear here.') : gifView === 'recent' ? t('Recently used GIFs appear here.') : t('No GIF found.')}
              </div>
            )}
            {giphyConfigured && (query.trim() || gifView === 'browse') && visibleGifs.length > 0 && (
              <div className="chat-gif-footer">
                <span>{t('Powered by GIPHY')}</span>
                {remoteHasMore && (
                  <button type="button" onClick={loadMoreGifs} disabled={remoteLoading}>
                    {remoteLoading ? t('Loading...') : t('Load more')}
                  </button>
                )}
              </div>
            )}
          </>
        )}
        {!reactionMode && mode === 'sticker' && (
          <>
            {!query.trim() && (
              <div className="chat-expression-filter-tabs" role="group" aria-label={t('Sticker collections')}>
                <button type="button" aria-pressed={stickerView === 'browse'} className={stickerView === 'browse' ? 'active' : ''} onClick={() => setStickerView('browse')}><Images size={14} aria-hidden="true" />{t('Browse')}</button>
                <button type="button" aria-pressed={stickerView === 'recent'} className={stickerView === 'recent' ? 'active' : ''} onClick={() => setStickerView('recent')} disabled={recentStickers.length === 0}><Clock3 size={14} aria-hidden="true" />{t('Recent')}</button>
                <button type="button" aria-pressed={stickerView === 'favorites'} className={stickerView === 'favorites' ? 'active' : ''} onClick={() => setStickerView('favorites')}><Star size={14} aria-hidden="true" />{t('Favorites')}</button>
              </div>
            )}
            <div className="chat-sticker-grid">
              {visibleStickers.map((entry) => {
                const favorite = favoriteStickerUrls.has(entry.imageUrl)
                return (
                  <div key={`${entry.id}-${entry.imageUrl}`} className="chat-sticker-card">
                    <button
                      type="button"
                      className="chat-sticker-item"
                      onClick={() => selectSticker(entry)}
                      title={entry.label}
                      aria-label={t('Send {{label}}', { label: entry.label })}
                    >
                      <InlineMediaImage src={entry.previewUrl ?? entry.imageUrl} alt={entry.label} className="chat-sticker-image" loading="lazy" />
                    </button>
                    <button
                      type="button"
                      className={`chat-media-favorite${favorite ? ' active' : ''}`}
                      onClick={() => setFavoriteStickers(toggleFavoriteSticker(entry))}
                      title={favorite ? t('Remove from favorites') : t('Add to favorites')}
                      aria-label={favorite ? t('Remove {{label}} from favorites', { label: entry.label }) : t('Add {{label}} to favorites', { label: entry.label })}
                      aria-pressed={favorite}
                    >
                      <Star size={14} fill={favorite ? 'currentColor' : 'none'} />
                    </button>
                  </div>
                )
              })}
            </div>
            {visibleStickers.length === 0 && (
              <div className="chat-emoji-empty">
                {stickerView === 'favorites' ? t('Favorite stickers appear here.') : stickerView === 'recent' ? t('Recently used stickers appear here.') : t('No sticker found.')}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
