import { getLocaleTag, t } from '../i18n'
import { Fragment, useRef, useEffect, useMemo, useState, useCallback, useLayoutEffect, type FormEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent, type ReactNode, type TouchEvent, type WheelEvent } from 'react'
import { createPortal } from 'react-dom'
import { COMPACT_LAYOUT_MAX_WIDTH } from '../layout'
import { AtSign, Hash, Volume2, X, Save, Search, ChevronLeft, Users, Star } from 'lucide-react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { Attachment, MessageReply } from '../types'
import type { GifOption } from '../emoji'
import type { MessageWithAuthor, Channel } from '../api'
import AvatarImage from './AvatarImage'
import MessageSearchPanel from './MessageSearchPanel'
import { COMPACT_LAYOUT_MEDIA_QUERY } from '../layout'
import type { DraftAttachmentItem } from '../draftAttachments'
import { openExternalUrl } from '../openExternalUrl'
import { parseInviteLinkCode } from '../inviteLinks'
import EmojiPicker from './EmojiPicker'
import InlineMediaImage from './InlineMediaImage'
import MessageInlineActions from './MessageInlineActions'
import { openPersonMenu, openProfile } from '../stores/people'
import { pointerAnchor } from '../menuAnchor'
import type { MenuAnchor } from '../useViewportMenu'
import { getFavoriteGifs, toggleFavoriteGif, getLastExpressionMode } from '../expressionPreferences'
import { countMessageCharacters, hasVisibleText, MESSAGE_COUNTER_THRESHOLD, MESSAGE_MAX_CHARACTERS, truncateMessage } from '../messageLength'
import { AttachmentLink } from './MessageAttachments'
import { getAttachmentIdentity } from './chatAttachmentCache'
import type { UiMessage } from './chatMessageLayout'
import AutoGrowTextarea from './AutoGrowTextarea'
import MessageReplyQuote from './MessageReplyQuote'
import LinkPreviewCards from './LinkPreviewCards'
import type { ReplyTarget } from '../messageReplies'
import { captureVisibleMessageAnchor, estimateMessageRowHeight, extractEmbeddedMediaMarkdown, getEmojiOnlyCount, isMessageGroupedAt, parseReplyContent } from './chatMessageLayout'
import { ReactionButton } from './MessageReactionButton'
import { useReadableTextColor } from '../hooks/useReadableTextColor'
import { describeSendError } from '../messageSendError'
import { LINK_SOURCE, linkInText, parseMessageMarkdown, type MarkdownNode } from '../messageMarkdown'
import { isTauri } from '../secureStorage'
import { useAppStore } from '../stores/app'
import { cancelVoiceJoinFromNavigation, joinVoiceChannelFromNavigation } from './voiceChannelNavigation'
import type { VoiceJoinStage } from '../webrtc/voiceJoinTiming'
import { prewarmVoiceConnection } from '../webrtc/voiceConnectionPrewarm'
import { useTypingIndicator } from '../typingIndicator'

/** What a connecting voice join is waiting for, in the user's words. */
const VOICE_JOIN_STAGE_TEXT: Record<VoiceJoinStage, string> = {
    microphoneMs: t('Waiting for your microphone.'),
    processingMs: t('Preparing your microphone.'),
    tokenMs: t('Getting voice access.'),
    turnMs: t('Preparing the connection.'),
    connectionMs: t('Connecting to the voice server.'),
    publicationMs: t('Starting your microphone.'),
}
import ChatComposer, { type MentionUser, type MessagePickerMode } from './ChatComposer'
import ChatHeader from './ChatHeader'
import { focusMessageComposerSoon } from '../messageComposerFocus'
import { copyToClipboard } from '../channelActions'
import { conversationLink } from '../conversationPaths'
import { useToastStore } from '../stores/toast'
import { currentMessageTextSize } from '../messageTextSize'

type UnreadDividerSnapshot = {
    channelId: string | null
    unreadCount: number
    messageIds: string[]
}

/** Synthetic entry for @all mention (server-wide). Shown at top when user types @. */
const MENTION_OR_LINK = new RegExp(`(@[^\\s@]{2,32}|${LINK_SOURCE})`, 'g')
const MENTION_ALL: MentionUser = { user_id: '__all__', username: 'all' }
const TOP_AUTO_LOAD_THRESHOLD_PX = 96
/* Reading down needs its next messages before the end is on screen. */
const NEWER_AUTO_LOAD_THRESHOLD_PX = 400
const IMAGE_PREVIEW_SELECTOR = '.chat-image-preview-backdrop'
const USER_SCROLL_INTENT_WINDOW_MS = 1200

type ReadingPosition = { messageId: string; offsetTop: number }
/** Where the user left each conversation while reading history (cleared at the latest message). */
const readingPositions = new Map<string, ReadingPosition>()

/** The text "Copy text" puts on the clipboard: a reply without its quote. */
function messageCopyText(content: string): string {
    return (parseReplyContent(content)?.replyBody ?? content).trim()
}

function mentionPresenceRank(status?: string | null): number {
    const normalized = (status ?? 'offline').toLowerCase()
    if (normalized === 'online' || normalized === 'dnd') return 0
    if (normalized === 'invisible') return 2
    return 1
}

function savedGifOption(url: string): GifOption {
    return {
        id: url,
        label: t('Saved GIF'),
        url,
        previewUrl: url,
        keywords: [],
    }
}
interface ChatAreaProps {
    activeChannel: Channel | undefined
    messages: UiMessage[]
    draftAttachments: DraftAttachmentItem[]
    messageInput: string
    onPickAttachments: (files: FileList | null) => void
    onRemoveAttachment: (index: number) => void
    onRetryAttachment?: (localId: string) => void
    onMessageInputChange: (value: string) => void
    onSendMessage: (e?: FormEvent, forceContent?: string) => void
    onRetryMessage: (clientId: string) => void
    onDeleteMessage?: (messageId: string) => void
    onReportMessage?: (msg: { id: string; author?: { user_id?: string; username?: string }; content: string }) => void
    /** "Mark unread" on a message of a server channel; resolves once the read mark moved. */
    onMarkUnread?: (messageId: string) => Promise<void>
    /** Changes when the open channel is marked read (Shift+Esc): its unread divider goes away. */
    unreadDividerResetKey?: number
    onReplyToMessage?: (msg: UiMessage) => void
    replyingTo?: ReplyTarget | null
    onCancelReply?: () => void
    editingMessageId?: string | null
    editingContent?: string
    onEditMessage?: (msg: { id: string; content: string; contentToEdit?: string; replyQuotePart?: string }) => void
    onEditingContentChange?: (value: string) => void
    onSaveEdit?: () => void
    onCancelEdit?: () => void
    currentUserId?: string | null
    canModerate?: boolean
    mentionUsers?: MentionUser[]
    /** When true, placeholder shows Message @name and the header uses @ instead of # */
    isDm?: boolean
    /** Group DMs show a people icon in the header instead of @ */
    isGroupDm?: boolean
    /** When true, the Messages/DM view is active (e.g. user switched back from Servers); used to scroll to bottom on re-enter */
    isViewActive?: boolean
    /** Pagination: more messages can be loaded above (older) */
    hasMoreOlder?: boolean
    loadingOlder?: boolean
    /** With `onReturnToLatest`: loads the messages after the shown older part. */
    loadingNewer?: boolean
    onLoadNewer?: () => void
    onLoadOlder?: () => void
    onScrollRefReady?: (el: HTMLDivElement | null) => void
    /** When set, show search in header and filter/search is handled by parent (e.g. displayedMessages) */
    searchQuery?: string
    /** When set, search results open in a separate panel and the conversation stays visible. `null` = loading. */
    searchResults?: MessageWithAuthor[] | null
    searchError?: string | null
    onRetrySearch?: () => void
    searchScopeLabel?: string
    onGoToSearchResult?: (messageId: string) => void
    searchJumpingMessageId?: string | null
    onSearchChange?: (value: string) => void
    /** Pinned messages for this channel; shown in header dropdown */
    pinnedMessages?: MessageWithAuthor[]
    onGoToPinnedMessage?: (messageId: string) => void
    pinnedJumpLoadingId?: string | null
    onReturnToLatest?: () => void
    /** Messages that arrived while `onReturnToLatest` is offered; the shown page leaves them out. */
    newSinceHistoricalCount?: number
    returningToLatest?: boolean
    onPinMessage?: (messageId: string) => void
    onUnpinMessage?: (messageId: string) => void
    onToggleReaction?: (messageId: string, emoji: string, reacted: boolean) => void
    /** Takes the cards of linked pages off an own message. */
    onRemoveLinkPreviews?: (messageId: string) => void
    canSendMessages?: boolean
    /** Shown in place of the composer placeholder when sending is blocked (for example a timeout). */
    composerBlockedMessage?: string | null
    typingIndicatorLabel?: string | null
    seenMessageId?: string | null
    showMemberSheetButton?: boolean
    onOpenMemberSheet?: () => void
    /** Desktop member panel state; when set, the member button toggles the panel. */
    memberPanelOpen?: boolean
    /** Compact layouts: opens the channel list without leaving the chat. */
    onOpenChannelList?: () => void
    channelListLabel?: string
    /** Opens an invite link of this Voxpery instance inside the app instead of a browser. */
    onOpenInviteLink?: (inviteCode: string) => void
    unreadDividerCount?: number
    loading?: boolean
    topContent?: ReactNode
    /** Extra buttons at the end of the header, e.g. group DM settings. */
    headerActions?: ReactNode
    emptyStateTitle?: string
    emptyStateDescription?: string
    emptyStateActions?: Array<{ label: string; onClick: () => void; variant?: 'primary' | 'secondary' }>
    jumpToMessageId?: string | null
    onJumpToMessageHandled?: () => void
}

export default function ChatArea({
    activeChannel,
    messages,
    draftAttachments,
    messageInput,
    onPickAttachments,
    onRemoveAttachment,
    onRetryAttachment,
    onMessageInputChange,
    onSendMessage,
    onRetryMessage,
    onDeleteMessage,
    onReportMessage,
    onMarkUnread,
    unreadDividerResetKey = 0,
    onReplyToMessage,
    replyingTo,
    onCancelReply,
    editingMessageId,
    editingContent = '',
    onEditMessage,
    onEditingContentChange,
    onSaveEdit,
    onCancelEdit,
    currentUserId,
    canModerate = false,
    mentionUsers = [],
    isDm = false,
    isGroupDm = false,
    isViewActive,
    hasMoreOlder = false,
    loadingOlder = false,
    loadingNewer = false,
    onLoadNewer,
    onLoadOlder,
    onScrollRefReady,
    searchQuery = '',
    searchResults,
    searchError,
    onRetrySearch,
    searchScopeLabel = t('this conversation'),
    onGoToSearchResult,
    searchJumpingMessageId = null,
    onSearchChange,
    pinnedMessages = [],
    onGoToPinnedMessage,
    pinnedJumpLoadingId = null,
    onReturnToLatest,
    newSinceHistoricalCount = 0,
    returningToLatest = false,
    onPinMessage,
    onUnpinMessage,
    onToggleReaction,
    onRemoveLinkPreviews,
    canSendMessages = true,
    composerBlockedMessage = null,
    typingIndicatorLabel: typingIndicatorLabelProp = null,
    seenMessageId = null,
    showMemberSheetButton = false,
    onOpenMemberSheet,
    memberPanelOpen,
    onOpenChannelList,
    channelListLabel,
    onOpenInviteLink,
    unreadDividerCount = 0,
    loading = false,
    topContent,
    headerActions,
    emptyStateTitle,
    emptyStateDescription,
    emptyStateActions,
    jumpToMessageId = null,
    onJumpToMessageHandled,
}: ChatAreaProps) {
    const readableTextColor = useReadableTextColor()
    const joinedVoiceChannelId = useAppStore((state) => state.joinedVoiceChannelId)
    const joiningVoiceChannelId = useAppStore((state) => state.joiningVoiceChannelId)
    const voiceJoinStage = useAppStore((state) => state.voiceJoinStage)
    const voiceJoinFailedChannelId = useAppStore((state) => state.voiceJoinFailedChannelId)
    const activeVoiceChannelId = activeChannel?.channel_type === 'voice' ? activeChannel.id : null
    // Opening a voice channel usually comes right before joining it.
    useEffect(() => {
        if (activeVoiceChannelId && joinedVoiceChannelId !== activeVoiceChannelId) prewarmVoiceConnection()
    }, [activeVoiceChannelId, joinedVoiceChannelId])
    const voiceParticipantCount = useAppStore((state) => Object.values(state.voiceStates).filter((channelId) => !!activeChannel && channelId === activeChannel.id).length)
    // The account is in voice, but on another tab or device rather than this one.
    const voiceElsewhereChannelId = useAppStore((state) => (
        currentUserId && !state.joinedVoiceChannelId ? state.voiceStates[currentUserId] ?? null : null
    ))
    const [useCompactMobileTimestamp, setUseCompactMobileTimestamp] = useState(
        () => typeof window !== 'undefined' ? window.innerWidth <= 520 : false
    )
    const [useMobileMessageLayout, setUseMobileMessageLayout] = useState(
        () => typeof window !== 'undefined' ? window.innerWidth <= COMPACT_LAYOUT_MAX_WIDTH : false
    )
    const chatAreaRef = useRef<HTMLDivElement | null>(null)
    const messagesScrollRef = useRef<HTMLDivElement>(null)
    const virtualListSpacerRef = useRef<HTMLDivElement | null>(null)
    const currentChatChannelId = activeChannel?.id ?? null
    const remainingCharacters = MESSAGE_MAX_CHARACTERS - countMessageCharacters(messageInput)
    // Set when pasted or typed text was cut to the limit, so the user is told instead of losing it silently.
    const [inputWasShortened, setInputWasShortened] = useState(false)
    const currentChatChannelIdRef = useRef<string | null>(currentChatChannelId)
    const [unreadDividerSnapshot, setUnreadDividerSnapshot] = useState<UnreadDividerSnapshot>({
        channelId: null,
        unreadCount: 0,
        messageIds: [],
    })
    const setMessagesScrollRef = useCallback(
        (el: HTMLDivElement | null) => {
            (messagesScrollRef as React.MutableRefObject<HTMLDivElement | null>).current = el
            onScrollRefReady?.(el)
        },
        [onScrollRefReady]
    )
    const shouldAutoScrollRef = useRef(true)
    const pendingSubmitAutoScrollRef = useRef(false)
    const lastBottomAnchoredChannelIdRef = useRef<string | null>(null)
    const pendingLatestAnchorChannelIdRef = useRef<string | null>(null)
    const scrollGenerationRef = useRef(0)
    const scrollbarDraggingRef = useRef(false)
    const resizeAutoScrollRafRef = useRef<number | null>(null)
    const pendingReactionBottomAnchorRef = useRef(false)
    const pendingReactionBottomAnchorTimeoutRef = useRef<number | null>(null)
    const reactionHistoryAnchorRef = useRef<{ messageId: string; offsetTop: number } | null>(null)
    const pendingReadingRestoreRef = useRef<({ channelId: string } & ReadingPosition) | null>(null)
    const userReadingHistoryRef = useRef(false)
    const userScrollIntentUntilRef = useRef(0)
    const lastKnownScrollTopRef = useRef(0)
    const touchStartYRef = useRef<number | null>(null)
    const preservingOlderMessagesRef = useRef(false)
    const olderLoadRequestedRef = useRef(false)
    const olderMessagesAnchorRef = useRef<{
        scrollTop: number
        scrollHeight: number
        messageId?: string
        messageIndex?: number
        offsetTop?: number
    } | null>(null)
    const prevViewActiveRef = useRef(isViewActive)
    const [showJumpToLatest, setShowJumpToLatest] = useState(false)
    // Bumped when a reading position must be restored without a channel or message change.
    const [readingRestoreRequest, setReadingRestoreRequest] = useState(0)
    const textareaRef = useRef<HTMLTextAreaElement>(null)
    const previousEditingIdRef = useRef(editingMessageId)
    useEffect(() => {
        // Saving or cancelling an edit puts the caret back in the message box.
        const finishedEditing = !!previousEditingIdRef.current && !editingMessageId
        previousEditingIdRef.current = editingMessageId
        if (finishedEditing) focusMessageComposerSoon()
    }, [editingMessageId])
    const attachmentInputRef = useRef<HTMLInputElement>(null)
    const [pinnedOpen, setPinnedOpen] = useState(false)
    // Who else is typing here; the composer reports this user's own typing (not shown to them).
    const typing = useTypingIndicator(activeChannel?.id ?? null, currentUserId)
    const typingIndicatorLabel = typingIndicatorLabelProp ?? typing.label
    const { sent: typingSent } = typing
    const [searchOpen, setSearchOpen] = useState(false)
    const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null)
    const pinnedDropdownRef = useRef<HTMLDivElement | null>(null)
    const highlightTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const searchInputRef = useRef<HTMLInputElement | null>(null)
    const searchTriggerRef = useRef<HTMLButtonElement | null>(null)
    const restoreSearchFocusRef = useRef(false)
    const searchDropdownRef = useRef<HTMLDivElement | null>(null)
    const searchHelpRef = useRef<HTMLDetailsElement | null>(null)
    const applySearchFilter = useCallback((token: 'from:' | 'has:attachment') => {
        const parts = searchQuery.trim().split(/\s+/).filter(Boolean)
        const nextParts = parts.filter((part) => {
            const normalized = part.toLowerCase()
            if (token === 'from:') return !normalized.startsWith('from:')
            return normalized !== 'has:attachment' && normalized !== 'has:attachments'
        })
        nextParts.push(token)
        const nextQuery = nextParts.join(' ')
        onSearchChange?.(nextQuery)
        if (searchHelpRef.current) searchHelpRef.current.open = false
        requestAnimationFrame(() => {
            searchInputRef.current?.focus()
            searchInputRef.current?.setSelectionRange(nextQuery.length, nextQuery.length)
        })
    }, [onSearchChange, searchQuery])
    const [mentionOpen, setMentionOpen] = useState(false)
    const [mentionStartIndex, setMentionStartIndex] = useState<number | null>(null)
    const [mentionQuery, setMentionQuery] = useState('')
    const [mentionActiveIndex, setMentionActiveIndex] = useState(0)
    const [clickedLink, setClickedLink] = useState<string | null>(null)
    const [messageMenu, setMessageMenu] = useState<{ messageId: string; anchor: MenuAnchor } | null>(null)
    const selectionBeforePressRef = useRef(false)
    const clickedLinkDialogRef = useRef<HTMLDivElement | null>(null)
    const clickedLinkTriggerRef = useRef<HTMLElement | null>(null)
    /** Invites of this instance open in the app; every other address is confirmed first. */
    const openMessageLink = (link: string, trigger: HTMLElement) => {
        const inviteCode = onOpenInviteLink ? parseInviteLinkCode(link) : null
        if (inviteCode && onOpenInviteLink) {
            onOpenInviteLink(inviteCode)
            return
        }
        clickedLinkTriggerRef.current = trigger
        setClickedLink(link)
    }
    const [emojiOpen, setEmojiOpen] = useState(false)
    const [messagePickerMode, setMessagePickerMode] = useState<MessagePickerMode>('emoji')
    const emojiPickerRef = useRef<HTMLDivElement | null>(null)
    const emojiPickerAnchorRef = useRef<HTMLButtonElement | null>(null)
    const messageInputWrapperRef = useRef<HTMLDivElement | null>(null)
    const [emojiPickerPosition, setEmojiPickerPosition] = useState<{
        top: number
        left: number
        width: number
        height: number
    } | null>(null)
    const [reactionPickerMessageId, setReactionPickerMessageId] = useState<string | null>(null)
    const reactionPickerRef = useRef<HTMLDivElement | null>(null)
    const reactionPickerAnchorRef = useRef<HTMLButtonElement | null>(null)
    const [reactionPickerPosition, setReactionPickerPosition] = useState<{ top: number; left: number } | null>(null)
    const [favoriteGifUrls, setFavoriteGifUrls] = useState(() => new Set(getFavoriteGifs().map((gif) => gif.url)))

    useEffect(() => {
        if (!clickedLink) return
        const dialog = clickedLinkDialogRef.current
        const buttons = Array.from(dialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])
        buttons[0]?.focus()
        const onKeyDown = (event: globalThis.KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                setClickedLink(null)
            } else if (event.key === 'Tab' && buttons.length > 0) {
                const first = buttons[0]
                const last = buttons[buttons.length - 1]
                if (!dialog?.contains(document.activeElement) || (event.shiftKey && document.activeElement === first)) {
                    event.preventDefault()
                    ;(event.shiftKey ? last : first).focus()
                } else if (!event.shiftKey && document.activeElement === last) {
                    event.preventDefault()
                    first.focus()
                }
            }
        }
        document.addEventListener('keydown', onKeyDown, true)
        const trigger = clickedLinkTriggerRef.current
        return () => {
            document.removeEventListener('keydown', onKeyDown, true)
            queueMicrotask(() => {
                if (trigger?.isConnected) trigger.focus()
            })
        }
    }, [clickedLink])

    const pinnedMessageIds = useMemo(() => new Set(pinnedMessages.map((m) => m.id)), [pinnedMessages])
    const mentionCandidates = useMemo(() => {
        const seen = new Set<string>()
        return mentionUsers
            .filter((member) => {
                const key = member.username.trim().toLowerCase()
                if (!key || seen.has(key)) return false
                if (key === 'all') return false
                seen.add(key)
                return true
            })
            .sort((a, b) => {
                const rankDiff = mentionPresenceRank(a.status) - mentionPresenceRank(b.status)
                if (rankDiff !== 0) return rankDiff
                return a.username.localeCompare(b.username)
            })
    }, [mentionUsers])
    const mentionSuggestions = useMemo(() => {
        if (!mentionOpen) return []
        const query = mentionQuery.trim().toLowerCase()
        const matches = mentionCandidates.filter((member) => member.username.toLowerCase().includes(query))
        // Names that begin with the typed letters come before names that only contain them.
        const beginsWithQuery = (member: MentionUser) => member.username.toLowerCase().startsWith(query)
        const filtered = [...matches.filter(beginsWithQuery), ...matches.filter((member) => !beginsWithQuery(member))]
        // @all notifies a server channel; a direct message only has its two participants.
        const showAll = !isDm && (query.length === 0 || 'all'.startsWith(query))
        const withAll = showAll ? [MENTION_ALL, ...filtered] : filtered
        return withAll.slice(0, 9)
    }, [isDm, mentionCandidates, mentionOpen, mentionQuery])

    const normalizedUnreadDividerCount = Number.isFinite(unreadDividerCount)
        ? Math.max(0, Math.trunc(unreadDividerCount))
        : 0
    const isCurrentViewActive = isViewActive !== false
    const memberButtonLabel = memberPanelOpen === undefined
        ? t('View members')
        : memberPanelOpen ? t('Hide member list') : t('Show member list')

    useLayoutEffect(() => {
        setUnreadDividerSnapshot((previous) => {
            if (previous.channelId !== currentChatChannelId) {
                if (!currentChatChannelId || !isCurrentViewActive || normalizedUnreadDividerCount <= 0) {
                    return {
                        channelId: currentChatChannelId,
                        unreadCount: normalizedUnreadDividerCount,
                        messageIds: [],
                    }
                }
            } else if (!isCurrentViewActive) {
                if (previous.messageIds.length === 0 && previous.unreadCount === 0) return previous
                return {
                    channelId: currentChatChannelId,
                    unreadCount: 0,
                    messageIds: [],
                }
            } else if (normalizedUnreadDividerCount <= 0) {
                // Search temporarily suppresses the divider by passing zero. Preserve
                // the open-chat snapshot so clearing search restores the same boundary.
                return previous
            } else if (
                previous.unreadCount === normalizedUnreadDividerCount
                && previous.messageIds.length > 0
            ) {
                return previous
            }

            if (!currentChatChannelId || !isCurrentViewActive || normalizedUnreadDividerCount <= 0) {
                return previous
            }

            const unreadCandidates = messages.filter((message) => (
                message.channel_id === currentChatChannelId
                && !message.clientId
                && (!currentUserId || message.author?.user_id !== currentUserId)
            ))
            if (unreadCandidates.length === 0) {
                return previous.channelId === currentChatChannelId
                    ? previous
                    : {
                        channelId: currentChatChannelId,
                        unreadCount: normalizedUnreadDividerCount,
                        messageIds: [],
                    }
            }

            return {
                channelId: currentChatChannelId,
                unreadCount: normalizedUnreadDividerCount,
                messageIds: unreadCandidates
                    .slice(-normalizedUnreadDividerCount)
                    .map((message) => message.id),
            }
        })
    }, [
        currentChatChannelId,
        currentUserId,
        isCurrentViewActive,
        messages,
        normalizedUnreadDividerCount,
    ])

    const storedUnreadIndex = useMemo(() => {
        if (!isCurrentViewActive || normalizedUnreadDividerCount <= 0) return -1
        if (unreadDividerSnapshot.channelId !== currentChatChannelId) return -1
        const unreadIds = new Set(unreadDividerSnapshot.messageIds)
        return messages.findIndex((message) => unreadIds.has(message.id))
    }, [
        currentChatChannelId,
        isCurrentViewActive,
        messages,
        normalizedUnreadDividerCount,
        unreadDividerSnapshot,
    ])

    // Messages from others that arrive while the user reads history get their own divider and
    // a count on the jump control instead of moving the conversation.
    const usesSearchPanel = searchResults !== undefined
    const showSearchPanel = usesSearchPanel && !!searchQuery.trim()
    // Without a results panel, the parent replaces the conversation with search results.
    const isSearching = !usesSearchPanel && !!searchQuery?.trim()
    const isHistoricalView = !!onReturnToLatest
    const [liveUnreadDivider, setLiveUnreadDivider] = useState<{ channelId: string; messageId: string } | null>(null)
    const [newWhileReadingCount, setNewWhileReadingCount] = useState(0)
    useEffect(() => {
        if (unreadDividerResetKey > 0) setLiveUnreadDivider(null)
    }, [unreadDividerResetKey])
    const conversationTailRef = useRef<{ channelId: string | null; lastId: string | null; mode: string } | null>(null)
    useEffect(() => {
        const last = messages[messages.length - 1]
        const mode = `${isSearching ? 'search' : 'chat'}:${isHistoricalView ? 'history' : 'live'}`
        const previous = conversationTailRef.current
        conversationTailRef.current = { channelId: currentChatChannelId, lastId: last?.id ?? null, mode }
        if (previous?.channelId !== currentChatChannelId) {
            setLiveUnreadDivider(null)
            setNewWhileReadingCount(0)
            return
        }
        if (!currentChatChannelId || previous.mode !== mode || mode !== 'chat:live') return
        if (!previous.lastId || !last || last.id === previous.lastId) return
        if (!userReadingHistoryRef.current && shouldAutoScrollRef.current) return
        const previousIndex = messages.findIndex((message) => message.id === previous.lastId)
        if (previousIndex < 0) return
        const arrived = messages.slice(previousIndex + 1).filter((message) => (
            !message.clientId && (!currentUserId || message.author?.user_id !== currentUserId)
        ))
        if (arrived.length === 0) return
        setLiveUnreadDivider((current) => (
            current?.channelId === currentChatChannelId ? current : { channelId: currentChatChannelId, messageId: arrived[0].id }
        ))
        setNewWhileReadingCount((count) => count + arrived.length)
    }, [currentChatChannelId, currentUserId, isHistoricalView, isSearching, messages])

    useEffect(() => {
        if (!showJumpToLatest) setNewWhileReadingCount(0)
    }, [showJumpToLatest])

    const firstUnreadIndex = useMemo(() => {
        if (storedUnreadIndex >= 0) return storedUnreadIndex
        if (isSearching || liveUnreadDivider?.channelId !== currentChatChannelId) return -1
        return messages.findIndex((message) => message.id === liveUnreadDivider.messageId)
    }, [currentChatChannelId, isSearching, liveUnreadDivider, messages, storedUnreadIndex])

    const virtualCount = messages.length + (typingIndicatorLabel ? 1 : 0)
    const reactionMessageIdsSignature = useMemo(
        () => messages.map((message) => message.id).join('|'),
        [messages],
    )
    const reactionRowSignatures = useMemo(() => messages.map((message) => {
        const reactions = Array.isArray(message.reactions)
            ? message.reactions.map((reaction) => `${reaction.emoji}:${reaction.count}`).join(',')
            : ''
        return reactions
    }), [messages])
    const reactionLayoutSignature = useMemo(
        () => reactionRowSignatures.join('|'),
        [reactionRowSignatures],
    )
    const previousReactionLayoutSnapshotRef = useRef({
        channelId: currentChatChannelId,
        messageIds: reactionMessageIdsSignature,
        reactions: reactionLayoutSignature,
        reactionRows: reactionRowSignatures,
    })

    const isAtBottom = useCallback((el: HTMLDivElement) => {
        const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight
        return distanceToBottom <= 4
    }, [])

    const runProgrammaticScroll = useCallback((fn: () => void) => {
        fn()
        lastKnownScrollTopRef.current = messagesScrollRef.current?.scrollTop ?? 0
    }, [])

    const cancelLatestAnchor = useCallback(() => {
        scrollGenerationRef.current += 1
        pendingLatestAnchorChannelIdRef.current = null
    }, [])

    const completeLatestAnchor = useCallback((channelId?: string | null) => {
        if (channelId && pendingLatestAnchorChannelIdRef.current !== channelId) return
        pendingLatestAnchorChannelIdRef.current = null
    }, [])

    const noteUserScrollIntent = useCallback(() => {
        userScrollIntentUntilRef.current = Date.now() + USER_SCROLL_INTENT_WINDOW_MS
    }, [])

    const syncJumpToLatestVisibility = useCallback(() => {
        const el = messagesScrollRef.current
        if (!el) return
        const distance = el.scrollHeight - el.scrollTop - el.clientHeight
        // Ignore small nudges; use distance rather than device-dependent wheel counts.
        const threshold = Math.min(320, Math.max(160, el.clientHeight * 0.4))
        setShowJumpToLatest(previous => messages.length > 0 && distance >= (previous ? threshold / 2 : threshold))
    }, [messages.length])

    const markUserReadingHistory = useCallback(() => {
        noteUserScrollIntent()
        cancelLatestAnchor()
        pendingReactionBottomAnchorRef.current = false
        if (pendingReactionBottomAnchorTimeoutRef.current != null) {
            window.clearTimeout(pendingReactionBottomAnchorTimeoutRef.current)
            pendingReactionBottomAnchorTimeoutRef.current = null
        }
        pendingReadingRestoreRef.current = null
        userReadingHistoryRef.current = true
        shouldAutoScrollRef.current = false
        syncJumpToLatestVisibility()
    }, [cancelLatestAnchor, noteUserScrollIntent, syncJumpToLatestVisibility])

    const lastVirtualTotalSizeRef = useRef<number | null>(null)
    /* A row that changed size while the conversation shows its newest message (a photo that
       decoded, a conversation measuring its rows) keeps that message at the bottom in the same
       frame. The virtualizer calls this once it has written the new sizes, before the paint;
       the resize observer further down would only catch up a frame later. */
    const keepNewestAtBottomAfterResize = useCallback(() => {
        const el = messagesScrollRef.current
        if (!el || el.clientHeight <= 0) return
        if (!shouldAutoScrollRef.current || userReadingHistoryRef.current) return
        if (preservingOlderMessagesRef.current || pendingReadingRestoreRef.current) return
        if (Date.now() <= userScrollIntentUntilRef.current) return
        const bottom = Math.max(0, el.scrollHeight - el.clientHeight)
        if (Math.abs(el.scrollTop - bottom) <= 1) return
        runProgrammaticScroll(() => {
            el.scrollTop = bottom
        })
    }, [runProgrammaticScroll])

    const rowVirtualizer = useVirtualizer({
        count: virtualCount,
        getScrollElement: () => messagesScrollRef.current,
        getItemKey: (index) => messages[index]?.id ?? (index === messages.length ? 'typing-indicator' : index),
        // Keep newly-added rows close to their final measured height so bottom-locked
        // chats do not visibly settle after the virtualizer's first measurement.
        estimateSize: (index) => estimateMessageRowHeight(
            messages,
            index,
            firstUnreadIndex,
            !!typingIndicatorLabel,
            useMobileMessageLayout,
            currentMessageTextSize(),
        ),
        measureElement: (el) => el?.getBoundingClientRect().height ?? 64,
        overscan: 8,
        anchorTo: 'end',
        scrollEndThreshold: 4,
        // Row positions and the list height are written straight to the DOM when a row is
        // measured or resized, before the browser paints. Through a React re-render they
        // landed a frame later, so a row that settled (an image decoding, a new conversation
        // measuring its rows) was first painted overlapping or away from the bottom.
        directDomUpdates: true,
        directDomUpdatesMode: 'position',
        onChange: (instance) => {
            // Scrolling alone leaves the size as it is; only a size change pins the bottom.
            const totalSize = instance.getTotalSize()
            if (totalSize === lastVirtualTotalSizeRef.current) return
            lastVirtualTotalSizeRef.current = totalSize
            keepNewestAtBottomAfterResize()
        },
    })

    const armReactionBottomAnchor = useCallback(() => {
        const el = messagesScrollRef.current
        if (el && isAtBottom(el) && !userReadingHistoryRef.current && !preservingOlderMessagesRef.current) {
            reactionHistoryAnchorRef.current = null
            pendingReactionBottomAnchorRef.current = true
            if (pendingReactionBottomAnchorTimeoutRef.current != null) {
                window.clearTimeout(pendingReactionBottomAnchorTimeoutRef.current)
            }
            pendingReactionBottomAnchorTimeoutRef.current = window.setTimeout(() => {
                pendingReactionBottomAnchorRef.current = false
                pendingReactionBottomAnchorTimeoutRef.current = null
            }, 5000)
        } else if (el && userReadingHistoryRef.current && !preservingOlderMessagesRef.current) {
            reactionHistoryAnchorRef.current = captureVisibleMessageAnchor(el)
        }
    }, [isAtBottom])

    const setVirtualListSpacer = useCallback((node: HTMLDivElement | null) => {
        virtualListSpacerRef.current = node
        rowVirtualizer.containerRef(node)
    }, [rowVirtualizer])

    const toggleReactionPreservingBottomAnchor = useCallback((messageId: string, emoji: string, reacted: boolean) => {
        if (!onToggleReaction) return
        armReactionBottomAnchor()
        onToggleReaction(messageId, emoji, reacted)
    }, [armReactionBottomAnchor, onToggleReaction])

    useLayoutEffect(() => {
        currentChatChannelIdRef.current = currentChatChannelId
    }, [currentChatChannelId])

    const restoreOlderMessagesAnchor = useCallback(() => {
        const el = messagesScrollRef.current
        const anchor = olderMessagesAnchorRef.current
        if (!el || !anchor) return
        if (anchor.messageId && typeof anchor.offsetTop === 'number') {
            const anchorIndex = messages.findIndex((message) => message.id === anchor.messageId)
            const anchoredMessage = Array
                .from(el.querySelectorAll<HTMLElement>('[data-message-id]'))
                .find((item) => item.dataset.messageId === anchor.messageId)
            if (!anchoredMessage && anchorIndex >= 0) {
                runProgrammaticScroll(() => {
                    rowVirtualizer.scrollToIndex(anchorIndex, { align: 'start' })
                    el.scrollTop = Math.max(0, el.scrollTop - Math.max(0, anchor.offsetTop ?? 0))
                    lastKnownScrollTopRef.current = el.scrollTop
                })
                shouldAutoScrollRef.current = false
                syncJumpToLatestVisibility()
                return
            }
            if (anchoredMessage) {
                const currentOffsetTop = anchoredMessage.getBoundingClientRect().top - el.getBoundingClientRect().top
                const delta = currentOffsetTop - anchor.offsetTop
                if (Math.abs(delta) > 1) {
                    runProgrammaticScroll(() => {
                        el.scrollTop += delta
                        lastKnownScrollTopRef.current = el.scrollTop
                    })
                }
                shouldAutoScrollRef.current = false
                syncJumpToLatestVisibility()
                return
            }
        }
        runProgrammaticScroll(() => {
            el.scrollTop = anchor.scrollTop + Math.max(0, el.scrollHeight - anchor.scrollHeight)
            lastKnownScrollTopRef.current = el.scrollTop
        })
        shouldAutoScrollRef.current = false
        syncJumpToLatestVisibility()
    }, [messages, rowVirtualizer, runProgrammaticScroll, syncJumpToLatestVisibility])

    const captureOlderMessagesAnchor = useCallback(() => {
        const el = messagesScrollRef.current
        if (!el) return null
        const scrollerRect = el.getBoundingClientRect()
        const messageItems = Array.from(el.querySelectorAll<HTMLElement>('[data-message-id]'))
        const firstVisibleItem = messageItems
            .map((item) => ({ item, rect: item.getBoundingClientRect() }))
            .filter(({ rect }) => rect.bottom > scrollerRect.top && rect.top < scrollerRect.bottom)
            .sort((a, b) => Math.abs(a.rect.top - scrollerRect.top) - Math.abs(b.rect.top - scrollerRect.top))[0]?.item
        const messageId = firstVisibleItem?.dataset.messageId
        const messageIndex = Number(firstVisibleItem?.dataset.index)
        return {
            scrollTop: el.scrollTop,
            scrollHeight: el.scrollHeight,
            messageId,
            messageIndex: Number.isFinite(messageIndex) ? messageIndex : undefined,
            offsetTop: firstVisibleItem ? firstVisibleItem.getBoundingClientRect().top - scrollerRect.top : undefined,
        }
    }, [])

    const startOlderMessagesLoad = useCallback(() => {
        if (!hasMoreOlder || loadingOlder || olderLoadRequestedRef.current) return
        if (!onLoadOlder || messages.length === 0) return
        olderLoadRequestedRef.current = true
        olderMessagesAnchorRef.current = captureOlderMessagesAnchor()
        cancelLatestAnchor()
        userReadingHistoryRef.current = true
        preservingOlderMessagesRef.current = true
        shouldAutoScrollRef.current = false
        syncJumpToLatestVisibility()
        onLoadOlder()
    }, [cancelLatestAnchor, captureOlderMessagesAnchor, hasMoreOlder, loadingOlder, messages.length, onLoadOlder, syncJumpToLatestVisibility])

    /* Jump to bottom before paint when opening/switching chats so the user does
       not see a visible "top -> bottom" scroll animation on first render. */
    const snapToBottom = useCallback((expectedChannelId?: string | null) => {
        const channelId = expectedChannelId ?? currentChatChannelId
        if (currentChatChannelIdRef.current !== channelId) return false
        if (!shouldAutoScrollRef.current || userReadingHistoryRef.current) return false
        if (preservingOlderMessagesRef.current) return false
        const el = messagesScrollRef.current
        if (!el || el.clientHeight <= 0) return false
        let snapped = false
        runProgrammaticScroll(() => {
            pendingReadingRestoreRef.current = null
            userReadingHistoryRef.current = false
            shouldAutoScrollRef.current = true
            setShowJumpToLatest(false)
            const lastIndex = rowVirtualizer.options.count - 1
            el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight)
            lastKnownScrollTopRef.current = el.scrollTop
            if (lastIndex >= 0) {
                rowVirtualizer.scrollToIndex(lastIndex, { align: 'end' })
            }
            snapped = true
        })
        const generation = scrollGenerationRef.current
        requestAnimationFrame(() => {
            if (generation !== scrollGenerationRef.current || currentChatChannelIdRef.current !== channelId) return
            if (!shouldAutoScrollRef.current || userReadingHistoryRef.current || preservingOlderMessagesRef.current) return
            const latest = messagesScrollRef.current
            if (!latest || latest.clientHeight <= 0) return
            runProgrammaticScroll(() => {
                userReadingHistoryRef.current = false
                shouldAutoScrollRef.current = true
                setShowJumpToLatest(false)
                latest.scrollTop = Math.max(0, latest.scrollHeight - latest.clientHeight)
                lastKnownScrollTopRef.current = latest.scrollTop
                const lastIndex = rowVirtualizer.options.count - 1
                if (lastIndex >= 0) {
                    rowVirtualizer.scrollToIndex(lastIndex, { align: 'end' })
                }
            })
        })
        return snapped
    }, [currentChatChannelId, rowVirtualizer, runProgrammaticScroll])
    const snapToBottomRef = useRef(snapToBottom)
    snapToBottomRef.current = snapToBottom

    const readingPositionKey = useCallback((channelId: string | null | undefined) => (
        channelId ? `${currentUserId ?? ''}:${channelId}` : null
    ), [currentUserId])

    const scheduleLatestAnchor = useCallback((channelId: string) => {
        cancelLatestAnchor()
        pendingLatestAnchorChannelIdRef.current = channelId
        shouldAutoScrollRef.current = true
        setShowJumpToLatest(false)
        snapToBottomRef.current(channelId)
    }, [cancelLatestAnchor])

    const syncAutoScrollState = useCallback(() => {
        if (activeChannel?.id && pendingLatestAnchorChannelIdRef.current === activeChannel.id) {
            shouldAutoScrollRef.current = true
            setShowJumpToLatest(false)
            return
        }
        // While a saved reading position is being restored the list can briefly sit at the
        // bottom (for example before the channel's messages render); that is not a return to latest.
        if (activeChannel?.id && pendingReadingRestoreRef.current?.channelId === activeChannel.id) {
            shouldAutoScrollRef.current = false
            return
        }
        if (preservingOlderMessagesRef.current) {
            shouldAutoScrollRef.current = false
            syncJumpToLatestVisibility()
            return
        }
        const el = messagesScrollRef.current
        if (!el) return
        if (userReadingHistoryRef.current) {
            // The end of an older part is not the latest message: more load below it.
            if (isAtBottom(el) && !isHistoricalView) {
                userReadingHistoryRef.current = false
                shouldAutoScrollRef.current = true
                setShowJumpToLatest(false)
                return
            }
            shouldAutoScrollRef.current = false
            syncJumpToLatestVisibility()
            return
        }
        // Layout/virtualizer scroll events are not a request to leave latest mode.
        if (!shouldAutoScrollRef.current) syncJumpToLatestVisibility()
        else setShowJumpToLatest(false)
    }, [activeChannel?.id, isAtBottom, isHistoricalView, syncJumpToLatestVisibility])

    const rememberReadingPosition = useCallback((el: HTMLDivElement) => {
        const positionKey = readingPositionKey(activeChannel?.id)
        if (!positionKey || pendingReadingRestoreRef.current || el.clientHeight <= 0) return
        if (isAtBottom(el) && !isHistoricalView) readingPositions.delete(positionKey)
        else if (userReadingHistoryRef.current && reactionHistoryAnchorRef.current) {
            readingPositions.set(positionKey, reactionHistoryAnchorRef.current)
        }
    }, [activeChannel?.id, isAtBottom, isHistoricalView, readingPositionKey])

    const handleMessagesScroll = useCallback(() => {
        const el = messagesScrollRef.current
        if (el) {
            const previousScrollTop = lastKnownScrollTopRef.current
            const currentScrollTop = el.scrollTop
            const hasRecentUserScrollIntent = Date.now() <= userScrollIntentUntilRef.current
            const movedUp = currentScrollTop < previousScrollTop - 1
            const pendingLatestForActiveChannel =
                !!activeChannel?.id && pendingLatestAnchorChannelIdRef.current === activeChannel.id
            const isUserInitiatedScroll = hasRecentUserScrollIntent || scrollbarDraggingRef.current
            // The user scrolling ends a pending restore, so leaving at the bottom forgets the old place.
            if (isUserInitiatedScroll && pendingReadingRestoreRef.current) {
                pendingReadingRestoreRef.current = null
            }
            if (currentScrollTop <= TOP_AUTO_LOAD_THRESHOLD_PX
                && isUserInitiatedScroll
                && (!pendingLatestForActiveChannel || hasRecentUserScrollIntent)) {
                startOlderMessagesLoad()
            }
            if (isHistoricalView && isUserInitiatedScroll && currentScrollTop > previousScrollTop
                && el.scrollHeight - currentScrollTop - el.clientHeight <= NEWER_AUTO_LOAD_THRESHOLD_PX) {
                onLoadNewer?.()
            }
            if (pendingLatestForActiveChannel && !isUserInitiatedScroll) {
                lastKnownScrollTopRef.current = currentScrollTop
                syncAutoScrollState()
                return
            }
            if (movedUp && isUserInitiatedScroll) {
                markUserReadingHistory()
            }
            if (userReadingHistoryRef.current && !preservingOlderMessagesRef.current) {
                reactionHistoryAnchorRef.current = captureVisibleMessageAnchor(el)
            }
            rememberReadingPosition(el)
            lastKnownScrollTopRef.current = currentScrollTop
        }
        syncAutoScrollState()
    }, [activeChannel?.id, isHistoricalView, markUserReadingHistory, onLoadNewer, rememberReadingPosition, startOlderMessagesLoad, syncAutoScrollState])

    const handleWheelScrollIntent = useCallback((event: WheelEvent<HTMLDivElement>) => {
        noteUserScrollIntent()
        if (event.deltaY < 0) {
            markUserReadingHistory()
        }
    }, [markUserReadingHistory, noteUserScrollIntent])

    const handlePointerDownScrollIntent = useCallback((event: PointerEvent<HTMLDivElement>) => {
        // Pointer events from message actions are interactions, not scroll intent.
        // The scrollbar itself targets the scroll container, so keep that path.
        if (event.target !== event.currentTarget) return
        scrollbarDraggingRef.current = true
        noteUserScrollIntent()
    }, [noteUserScrollIntent])

    useEffect(() => {
        const releaseScrollbar = () => { scrollbarDraggingRef.current = false }
        window.addEventListener('pointerup', releaseScrollbar)
        window.addEventListener('pointercancel', releaseScrollbar)
        window.addEventListener('blur', releaseScrollbar)
        return () => {
            window.removeEventListener('pointerup', releaseScrollbar)
            window.removeEventListener('pointercancel', releaseScrollbar)
            window.removeEventListener('blur', releaseScrollbar)
        }
    }, [])

    const handleScrollKeyIntent = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
        if (event.target !== event.currentTarget) return
        if (!['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) return
        noteUserScrollIntent()
        if (['ArrowUp', 'PageUp', 'Home'].includes(event.key) || (event.key === ' ' && event.shiftKey)) {
            markUserReadingHistory()
        }
    }, [markUserReadingHistory, noteUserScrollIntent])

    const handleTouchStart = useCallback((event: TouchEvent<HTMLDivElement>) => {
        noteUserScrollIntent()
        touchStartYRef.current = event.touches[0]?.clientY ?? null
    }, [noteUserScrollIntent])

    const handleTouchMoveScrollIntent = useCallback((event: TouchEvent<HTMLDivElement>) => {
        noteUserScrollIntent()
        const startY = touchStartYRef.current
        const nextY = event.touches[0]?.clientY ?? null
        if (startY != null && nextY != null && nextY > startY + 2) {
            markUserReadingHistory()
        }
        touchStartYRef.current = nextY
    }, [markUserReadingHistory, noteUserScrollIntent])

    /* When switching channel/DM, return to where the user was reading history,
       or anchor to the latest content when they had left it at the bottom.
       Do not run this for pagination prepends; loading older messages must
       preserve the user's scroll anchor. */
    useLayoutEffect(() => {
        const channelId = activeChannel?.id ?? null
        if (lastBottomAnchoredChannelIdRef.current === channelId) return
        lastBottomAnchoredChannelIdRef.current = channelId
        if (!channelId) return
        userReadingHistoryRef.current = false
        userScrollIntentUntilRef.current = 0
        scrollbarDraggingRef.current = false
        lastKnownScrollTopRef.current = messagesScrollRef.current?.scrollTop ?? 0
        preservingOlderMessagesRef.current = false
        olderMessagesAnchorRef.current = null
        reactionHistoryAnchorRef.current = null
        pendingReadingRestoreRef.current = null
        const saved = readingPositions.get(readingPositionKey(channelId) ?? '')
        if (saved) {
            cancelLatestAnchor()
            pendingReadingRestoreRef.current = { channelId, ...saved }
            userReadingHistoryRef.current = true
            shouldAutoScrollRef.current = false
            return
        }
        shouldAutoScrollRef.current = true
        scheduleLatestAnchor(channelId)
        return () => {
            cancelLatestAnchor()
        }
    }, [activeChannel?.id, cancelLatestAnchor, readingPositionKey, scheduleLatestAnchor])

    /* Apply a saved reading position once its message is rendered. It is re-applied while
       the conversation loads (the latest page may arrive after the cached history) until the
       user scrolls. If the message is no longer loaded, fall back to the latest message. */
    useLayoutEffect(() => {
        const pending = pendingReadingRestoreRef.current
        const el = messagesScrollRef.current
        // A hidden view has no layout yet; restore once it is visible again.
        if (!pending || pending.channelId !== activeChannel?.id || !el || el.clientHeight <= 0) return
        const index = messages.findIndex((message) => message.id === pending.messageId)
        if (index < 0) {
            if (loading || messages.length === 0) return
            pendingReadingRestoreRef.current = null
            readingPositions.delete(readingPositionKey(pending.channelId) ?? '')
            userReadingHistoryRef.current = false
            scheduleLatestAnchor(pending.channelId)
            return
        }
        const apply = () => {
            if (pendingReadingRestoreRef.current !== pending) return
            const row = Array.from(el.querySelectorAll<HTMLElement>('[data-message-id]'))
                .find((item) => item.dataset.messageId === pending.messageId)
            if (!row) {
                runProgrammaticScroll(() => rowVirtualizer.scrollToIndex(index, { align: 'start' }))
                return
            }
            const delta = row.getBoundingClientRect().top - el.getBoundingClientRect().top - pending.offsetTop
            if (Math.abs(delta) > 1) runProgrammaticScroll(() => { el.scrollTop += delta })
            syncJumpToLatestVisibility()
        }
        apply()
        let secondFrame = 0
        const firstFrame = window.requestAnimationFrame(() => {
            apply()
            secondFrame = window.requestAnimationFrame(apply)
        })
        return () => {
            window.cancelAnimationFrame(firstFrame)
            window.cancelAnimationFrame(secondFrame)
        }
    }, [activeChannel?.id, loading, messages, readingPositionKey, readingRestoreRequest, rowVirtualizer, runProgrammaticScroll, scheduleLatestAnchor, syncJumpToLatestVisibility])

    /* Scroll to bottom when opening a chat or when messages load (e.g. DM opened
       from Messages view). useLayoutEffect keeps the first painted frame already
       anchored to the latest message. */
    useLayoutEffect(() => {
        if (messages.length === 0) return
        const pendingLatest = !!activeChannel?.id && pendingLatestAnchorChannelIdRef.current === activeChannel.id
        if (!pendingLatest && !shouldAutoScrollRef.current) return
        shouldAutoScrollRef.current = true
        const snapped = snapToBottom(pendingLatest ? activeChannel.id : undefined)
        if (pendingLatest && snapped && activeChannel?.id && !loading) {
            const channelId = activeChannel.id
            const generation = scrollGenerationRef.current
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    if (generation !== scrollGenerationRef.current) return
                    completeLatestAnchor(channelId)
                })
            })
        }
    }, [activeChannel?.id, completeLatestAnchor, messages, loading, unreadDividerCount, snapToBottom])

    useLayoutEffect(() => {
        const previousSnapshot = previousReactionLayoutSnapshotRef.current
        previousReactionLayoutSnapshotRef.current = {
            channelId: currentChatChannelId,
            messageIds: reactionMessageIdsSignature,
            reactions: reactionLayoutSignature,
            reactionRows: reactionRowSignatures,
        }
        const isReactionOnlyUpdate = previousSnapshot.channelId === currentChatChannelId
            && previousSnapshot.messageIds === reactionMessageIdsSignature
            && previousSnapshot.reactions !== reactionLayoutSignature
        if (!isReactionOnlyUpdate) return
        reactionRowSignatures.forEach((signature, index) => {
            if (signature === previousSnapshot.reactionRows[index]) return
            const row = messagesScrollRef.current?.querySelector<HTMLElement>(
                `.virtual-list-item[data-index="${index}"]`,
            )
            if (row) rowVirtualizer.measureElement(row)
        })
        const historyAnchor = reactionHistoryAnchorRef.current
        const hasPendingBottomAnchor = pendingReactionBottomAnchorRef.current
        pendingReactionBottomAnchorRef.current = false
        if (pendingReactionBottomAnchorTimeoutRef.current != null) {
            window.clearTimeout(pendingReactionBottomAnchorTimeoutRef.current)
            pendingReactionBottomAnchorTimeoutRef.current = null
        }
        if (historyAnchor && userReadingHistoryRef.current && !preservingOlderMessagesRef.current) {
            const restoreHistoryAnchor = () => {
                const el = messagesScrollRef.current
                if (!el) return
                const row = Array.from(el.querySelectorAll<HTMLElement>('[data-message-id]'))
                    .find((item) => item.dataset.messageId === historyAnchor.messageId)
                if (!row) return
                const currentOffset = row.getBoundingClientRect().top - el.getBoundingClientRect().top
                const delta = currentOffset - historyAnchor.offsetTop
                if (Math.abs(delta) <= 1) return
                runProgrammaticScroll(() => {
                    el.scrollTop += delta
                    lastKnownScrollTopRef.current = el.scrollTop
                })
            }
            restoreHistoryAnchor()
            const rafId = window.requestAnimationFrame(() => {
                restoreHistoryAnchor()
                const el = messagesScrollRef.current
                if (el) reactionHistoryAnchorRef.current = captureVisibleMessageAnchor(el)
            })
            return () => window.cancelAnimationFrame(rafId)
        }
        if (!hasPendingBottomAnchor && !shouldAutoScrollRef.current) return
        if (userReadingHistoryRef.current || preservingOlderMessagesRef.current) return

        shouldAutoScrollRef.current = true
        snapToBottom()
        const rafId = window.requestAnimationFrame(() => {
            if (!shouldAutoScrollRef.current || userReadingHistoryRef.current || preservingOlderMessagesRef.current) return
            snapToBottom()
        })
        return () => window.cancelAnimationFrame(rafId)
    }, [currentChatChannelId, reactionLayoutSignature, reactionMessageIdsSignature, reactionRowSignatures, rowVirtualizer, runProgrammaticScroll, snapToBottom])

    /* If user sends while reading older messages, force snap to newest after the new row mounts. */
    useLayoutEffect(() => {
        if (!pendingSubmitAutoScrollRef.current) return
        if (messages.length === 0) return
        shouldAutoScrollRef.current = true
        snapToBottom()
        requestAnimationFrame(() => {
            snapToBottom()
            pendingSubmitAutoScrollRef.current = false
        })
    }, [messages.length, snapToBottom])

    useLayoutEffect(() => {
        if (draftAttachments.length === 0) return
        if (!shouldAutoScrollRef.current) return
        snapToBottom()
    }, [draftAttachments.length, snapToBottom])

    useLayoutEffect(() => {
        if (!preservingOlderMessagesRef.current) return
        const generation = scrollGenerationRef.current
        let frameId: number
        restoreOlderMessagesAnchor()
        frameId = requestAnimationFrame(() => {
            if (generation !== scrollGenerationRef.current) return
            restoreOlderMessagesAnchor()
            frameId = requestAnimationFrame(() => {
                if (generation !== scrollGenerationRef.current) return
                restoreOlderMessagesAnchor()
                if (!loadingOlder) {
                    preservingOlderMessagesRef.current = false
                    olderMessagesAnchorRef.current = null
                    // Scroll events during the load skip the reading position; record it now.
                    const el = messagesScrollRef.current
                    if (el && userReadingHistoryRef.current) {
                        reactionHistoryAnchorRef.current = captureVisibleMessageAnchor(el)
                        rememberReadingPosition(el)
                    }
                }
            })
        })
        return () => cancelAnimationFrame(frameId)
    }, [loadingOlder, messages.length, rememberReadingPosition, restoreOlderMessagesAnchor])

    useEffect(() => {
        if (loadingOlder) return
        olderLoadRequestedRef.current = false
    }, [activeChannel?.id, loadingOlder, messages.length])

    useEffect(() => {
        const spacer = virtualListSpacerRef.current
        const scroller = messagesScrollRef.current
        if (!scroller || typeof ResizeObserver === 'undefined') return
        const channelId = currentChatChannelIdRef.current
        const observer = new ResizeObserver(() => {
            if (currentChatChannelIdRef.current !== channelId) return
            if (!shouldAutoScrollRef.current) return
            if (userReadingHistoryRef.current) return
            if (preservingOlderMessagesRef.current) return
            const el = messagesScrollRef.current
            if (el && Date.now() <= userScrollIntentUntilRef.current && !isAtBottom(el)) return
            if (resizeAutoScrollRafRef.current != null) return
            resizeAutoScrollRafRef.current = window.requestAnimationFrame(() => {
                resizeAutoScrollRafRef.current = null
                if (!shouldAutoScrollRef.current || userReadingHistoryRef.current || preservingOlderMessagesRef.current) return
                snapToBottom()
            })
        })
        if (spacer) observer.observe(spacer)
        observer.observe(scroller)
        return () => {
            observer.disconnect()
            if (resizeAutoScrollRafRef.current != null) {
                window.cancelAnimationFrame(resizeAutoScrollRafRef.current)
                resizeAutoScrollRafRef.current = null
            }
        }
    }, [activeChannel?.id, isAtBottom, loading, messages.length, snapToBottom])

    /* When the view becomes visible again (Social <-> Servers), return to the saved reading
       position, or to the latest message when the conversation was left at the bottom. */
    useLayoutEffect(() => {
        const becameVisible = isViewActive === true && prevViewActiveRef.current === false
        prevViewActiveRef.current = isViewActive ?? true
        if (!becameVisible || messages.length === 0) return
        preservingOlderMessagesRef.current = false
        olderMessagesAnchorRef.current = null
        userScrollIntentUntilRef.current = 0
        const channelId = activeChannel?.id
        const saved = channelId ? readingPositions.get(readingPositionKey(channelId) ?? '') : undefined
        if (channelId && saved) {
            cancelLatestAnchor()
            pendingReadingRestoreRef.current = { channelId, ...saved }
            userReadingHistoryRef.current = true
            shouldAutoScrollRef.current = false
            setReadingRestoreRequest((request) => request + 1)
            return
        }
        userReadingHistoryRef.current = false
        shouldAutoScrollRef.current = true
        if (channelId) scheduleLatestAnchor(channelId)
    }, [activeChannel?.id, cancelLatestAnchor, isViewActive, messages.length, readingPositionKey, scheduleLatestAnchor])

    /* When replying to a message, scroll so the replied-to message stays visible above the reply bar */
    useEffect(() => {
        // A reply that came back with a failed send leaves the list where it is.
        if (!replyingTo?.id || replyingTo.restored || messages.length === 0) return
        const index = messages.findIndex((m) => m.id === replyingTo.id)
        if (index < 0) return
        markUserReadingHistory()
        rowVirtualizer.scrollToIndex(index, { align: 'start', behavior: 'smooth' })
        // eslint-disable-next-line react-hooks/exhaustive-deps -- only scroll when reply target is set
    }, [replyingTo?.id])

    const getInitial = (name: string) => (name || '?').charAt(0).toUpperCase()
    const getAuthorAvatarUrl = (author: { avatar_url?: string | null; avatarUrl?: string | null }) => {
        const url = author?.avatar_url ?? author?.avatarUrl
        return typeof url === 'string' ? url.trim() : null
    }

    const formatTime = (dateStr: string) => {
        const d = new Date(dateStr)
        return d.toLocaleTimeString(getLocaleTag(), { hour: '2-digit', minute: '2-digit' })
    }

    const formatDate = (dateStr: string) => {
        const d = new Date(dateStr)
        const today = new Date()
        if (d.toDateString() === today.toDateString()) return t('Today at {{time}}', { time: formatTime(dateStr) })
        return d.toLocaleDateString(getLocaleTag(), { month: 'short', day: 'numeric', year: 'numeric' }) + ' ' + formatTime(dateStr)
    }

    const formatPinnedDate = (dateStr: string) => {
        const d = new Date(dateStr)
        const today = new Date()
        const yesterday = new Date(today)
        yesterday.setDate(yesterday.getDate() - 1)
        const time = formatTime(dateStr)
        if (d.toDateString() === today.toDateString()) return t('Today, {{time}}', { time })
        if (d.toDateString() === yesterday.toDateString()) return t('Yesterday, {{time}}', { time })
        return d.toLocaleDateString(getLocaleTag(), { month: 'short', day: 'numeric' }) + ', ' + time
    }

    const formatMessageTimestamp = (dateStr: string) => {
        if (useCompactMobileTimestamp) return formatTime(dateStr)
        return formatDate(dateStr)
    }

    const formatDayDivider = (dateStr: string) => {
        const d = new Date(dateStr)
        const today = new Date()
        const yesterday = new Date(today)
        yesterday.setDate(yesterday.getDate() - 1)
        if (d.toDateString() === today.toDateString()) return t('Today')
        if (d.toDateString() === yesterday.toDateString()) return t('Yesterday')
        return d.toLocaleDateString(getLocaleTag(), { day: 'numeric', month: 'long', year: 'numeric' })
    }

    const isSeenMessage = (messageId: string) => {
        if (!seenMessageId) return false
        const messageIndex = messages.findIndex((message) => message.id === messageId)
        const seenIndex = messages.findIndex((message) => message.id === seenMessageId)
        return messageIndex >= 0 && seenIndex >= 0 && messageIndex <= seenIndex
    }

    const isNewMessageDay = (index: number) => {
        if (index <= 0) return true
        const current = messages[index]
        const previous = messages[index - 1]
        if (!current?.created_at || !previous?.created_at) return false
        return new Date(current.created_at).toDateString() !== new Date(previous.created_at).toDateString()
    }

    const isGroupedMessage = (index: number) => {
        return isMessageGroupedAt(messages, index, firstUnreadIndex)
    }

    const latestMessagesRef = useRef(messages)
    latestMessagesRef.current = messages
    const centeringFrameRef = useRef(0)
    /* Shows a message in the middle of the list and highlights it. Rows around it are measured
       only once they render, which moves the message again, so it is put back in the middle until
       it stays there. A scroll by the user ends this. */
    const scrollToMessageId = useCallback((messageId: string, onShown?: () => void) => {
        setPinnedOpen(false)
        if (!latestMessagesRef.current.some((message) => message.id === messageId)) return
        markUserReadingHistory()
        userScrollIntentUntilRef.current = 0
        if (highlightTimeoutRef.current) clearTimeout(highlightTimeoutRef.current)
        setHighlightedMessageId(messageId)
        highlightTimeoutRef.current = setTimeout(() => {
            setHighlightedMessageId(null)
            highlightTimeoutRef.current = null
        }, 2500)
        const generation = scrollGenerationRef.current
        let frames = 0
        let settledFrames = 0
        const center = () => {
            const el = messagesScrollRef.current
            const interrupted = generation !== scrollGenerationRef.current || userScrollIntentUntilRef.current > 0
            const index = latestMessagesRef.current.findIndex((message) => message.id === messageId)
            if (!el || index < 0 || interrupted) return
            const row = Array.from(el.querySelectorAll<HTMLElement>('[data-message-id]'))
                .find((candidate) => candidate.dataset.messageId === messageId)
            const before = el.scrollTop
            runProgrammaticScroll(() => {
                if (row) {
                    const rowRect = row.getBoundingClientRect()
                    // A message taller than the list starts at its top.
                    const gap = Math.max(0, (el.clientHeight - rowRect.height) / 2)
                    el.scrollTop += rowRect.top - el.getBoundingClientRect().top - gap
                } else {
                    el.scrollTop = rowVirtualizer.getOffsetForIndex(index, 'center')?.[0] ?? el.scrollTop
                }
            })
            settledFrames = row && Math.abs(el.scrollTop - before) <= 1 ? settledFrames + 1 : 0
            frames += 1
            const done = settledFrames === 3 || frames === 40
            if (!done) centeringFrameRef.current = requestAnimationFrame(center)
            else {
                syncAutoScrollState()
                if (row) onShown?.()
            }
        }
        cancelAnimationFrame(centeringFrameRef.current)
        center()
    }, [markUserReadingHistory, rowVirtualizer, runProgrammaticScroll, syncAutoScrollState])

    useEffect(() => () => {
        if (highlightTimeoutRef.current) clearTimeout(highlightTimeoutRef.current)
        cancelAnimationFrame(centeringFrameRef.current)
    }, [])

    useLayoutEffect(() => {
        if (!jumpToMessageId || messages.length === 0) return
        const exists = messages.some((message) => message.id === jumpToMessageId)
        if (!exists) return
        shouldAutoScrollRef.current = false
        let cancelled = false
        scrollToMessageId(jumpToMessageId, () => {
            if (!cancelled) onJumpToMessageHandled?.()
        })
        return () => {
            cancelled = true
        }
    }, [jumpToMessageId, messages, onJumpToMessageHandled, scrollToMessageId])

    const closeMentionMenu = () => {
        setMentionOpen(false)
        setMentionStartIndex(null)
        setMentionQuery('')
        setMentionActiveIndex(0)
    }

    const getMentionContext = (value: string, cursor: number | null) => {
        if (cursor == null || cursor < 0) return null
        const left = value.slice(0, cursor)
        const atIndex = left.lastIndexOf('@')
        if (atIndex < 0) return null
        const prefixChar = atIndex === 0 ? ' ' : left[atIndex - 1]
        if (!/\s/.test(prefixChar)) return null
        const query = left.slice(atIndex + 1)
        if (/\s/.test(query) || query.length > 32) return null
        return { start: atIndex, query }
    }

    const syncMentionMenu = (value: string, cursor: number | null) => {
        const ctx = getMentionContext(value, cursor)
        if (!ctx) {
            closeMentionMenu()
            return
        }
        setMentionOpen(true)
        setMentionStartIndex(ctx.start)
        setMentionQuery(ctx.query)
        setMentionActiveIndex(0)
    }

    const applyMention = (member: MentionUser) => {
        if (mentionStartIndex == null || !textareaRef.current) return
        const input = textareaRef.current
        const cursor = input.selectionStart ?? messageInput.length
        const before = messageInput.slice(0, mentionStartIndex)
        const after = messageInput.slice(cursor)
        const mentionText = `@${member.username} `
        const next = `${before}${mentionText}${after}`
        onMessageInputChange(truncateMessage(next, MESSAGE_MAX_CHARACTERS))
        closeMentionMenu()
        requestAnimationFrame(() => {
            textareaRef.current?.focus()
            const pos = before.length + mentionText.length
            textareaRef.current?.setSelectionRange(pos, pos)
        })
    }

    const handleInputChange = (value: string, cursor: number | null) => {
        const bounded = truncateMessage(value, MESSAGE_MAX_CHARACTERS)
        setInputWasShortened(bounded.length < value.length)
        onMessageInputChange(bounded)
        typing.draftChanged(bounded)
        syncMentionMenu(bounded, cursor)
    }

    const submitMessage = useCallback((forceContent?: string) => {
        const hasForcedContent = typeof forceContent === 'string' && hasVisibleText(forceContent)
        const hasText = hasVisibleText(messageInput)
        const hasAttachments = draftAttachments.length > 0
        if (!hasForcedContent && !hasText && !hasAttachments) return
        userReadingHistoryRef.current = false
        preservingOlderMessagesRef.current = false
        olderMessagesAnchorRef.current = null
        pendingSubmitAutoScrollRef.current = true
        shouldAutoScrollRef.current = true
        typingSent()
        onSendMessage(undefined, forceContent)
        snapToBottom()
        requestAnimationFrame(() => {
            snapToBottom()
        })
    }, [draftAttachments.length, messageInput, onSendMessage, snapToBottom, typingSent])

    const canStartEditing = !!(onEditMessage && onSaveEdit && onCancelEdit)
    const startEditing = (msg: { id: string; content: string; reply_to?: MessageReply | null }) => {
        if (!onEditMessage) return
        const parsed = msg.reply_to ? null : parseReplyContent(msg.content)
        if (parsed) {
            const quotePart = msg.content.slice(0, msg.content.indexOf('\n\n'))
            onEditMessage({ id: msg.id, content: msg.content, contentToEdit: parsed.replyBody, replyQuotePart: quotePart })
        } else {
            onEditMessage({ id: msg.id, content: msg.content })
        }
    }
    const pushToast = useToastStore((state) => state.pushToast)
    // A group has no single other person, so everyone there can still be written to directly.
    const authorPlace = (userId: string) => isDm
        ? { serverId: null, inDm: useAppStore.getState().dmChannels.some((channel) => channel.id === activeChannel?.id && !channel.is_group && channel.peer_id === userId) }
        : { serverId: activeChannel?.server_id ?? null }

    /** Names and pictures open the menu of the person, the rest of a message opens the message menu. */
    const openMessageMenu = (event: ReactMouseEvent<HTMLElement>, message: UiMessage) => {
        const target = event.target as HTMLElement
        const mention = target.closest('.mention-pill:not(.mention-pill-all)')
        const mentioned = mention && mentionUsers.find((user) => `@${user.username}`.toLowerCase() === mention.textContent?.toLowerCase())
        const person = mentioned
            ? { ...mentioned, role: '' }
            : target.closest('.message-author, .message-avatar[role="button"]') ? { ...message.author, role: '' } : null
        if (person) {
            event.preventDefault()
            openPersonMenu(person, authorPlace(person.user_id), pointerAnchor(event))
            return
        }
        // Selected text, links, pictures and text boxes keep the browser's own menu.
        if (message.clientId || selectionBeforePressRef.current || target.closest('a, img, video, audio, input, textarea, .message-inline-actions, .message-attachments')) return
        event.preventDefault()
        // On a Mac the right-click itself selects the word under the pointer.
        window.getSelection()?.removeAllRanges()
        setMessageMenu({ messageId: message.id, anchor: pointerAnchor(event) })
    }
    // The divider starts at the first message of someone else from the chosen one on, like the
    // unread count of the channel.
    const markUnreadFrom = (messageId: string) => {
        if (!onMarkUnread || !currentChatChannelId) return
        const channelId = currentChatChannelId
        const index = messages.findIndex((message) => message.id === messageId)
        const firstUnread = index < 0 ? undefined : messages.slice(index).find((message) => (
            !message.clientId && (!currentUserId || message.author?.user_id !== currentUserId)
        ))
        void onMarkUnread(messageId).then(() => {
            if (firstUnread) setLiveUnreadDivider({ channelId, messageId: firstUnread.id })
        }).catch(() => {
            pushToast({ level: 'error', title: t('Could not mark unread'), message: t('Try again.') })
        })
    }

    const insertEmoji = (emoji: string) => {
        if (!canSendMessages) return
        const isInstantMedia = /^!\[gif\]\(https?:\/\/[^\s)]+\)$/i.test(emoji.trim())
        if (isInstantMedia) {
            submitMessage(emoji.trim())
            setEmojiOpen(false)
            closeMentionMenu()
            return
        }
        const inputEl = textareaRef.current
        const start = inputEl?.selectionStart ?? messageInput.length
        const end = inputEl?.selectionEnd ?? start
        const next = `${messageInput.slice(0, start)}${emoji}${messageInput.slice(end)}`
        onMessageInputChange(truncateMessage(next, MESSAGE_MAX_CHARACTERS))
        setEmojiOpen(false)
        requestAnimationFrame(() => {
            const pos = start + emoji.length
            textareaRef.current?.focus()
            textareaRef.current?.setSelectionRange(pos, pos)
            syncMentionMenu(next, pos)
        })
    }

    const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        if (!canSendMessages) {
            e.preventDefault()
            return
        }
        if (mentionOpen && mentionSuggestions.length > 0) {
            if (e.key === 'ArrowDown') {
                e.preventDefault()
                setMentionActiveIndex((idx) => (idx + 1) % mentionSuggestions.length)
                return
            }
            if (e.key === 'ArrowUp') {
                e.preventDefault()
                setMentionActiveIndex((idx) => (idx - 1 + mentionSuggestions.length) % mentionSuggestions.length)
                return
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
                e.preventDefault()
                applyMention(mentionSuggestions[mentionActiveIndex] ?? mentionSuggestions[0])
                return
            }
            if (e.key === 'Escape') {
                e.preventDefault()
                closeMentionMenu()
                return
            }
        }
        // Up in an empty box edits the user's last message in this conversation.
        if (e.key === 'ArrowUp' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && !messageInput && canStartEditing) {
            const own = [...messages].reverse().find((message) => (
                !message.clientId && !!currentUserId && message.author?.user_id === currentUserId
            ))
            if (own) {
                e.preventDefault()
                startEditing(own)
                return
            }
        }
        if (e.key === 'Escape' && replyingTo && onCancelReply && !e.nativeEvent.isComposing) {
            e.preventDefault()
            e.stopPropagation()
            onCancelReply()
            return
        }
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            submitMessage()
        }
    }

    const toggleMessagePicker = (anchor: HTMLButtonElement) => {
        if (!canSendMessages) return
        emojiPickerAnchorRef.current = anchor
        if (!emojiOpen) setMessagePickerMode(getLastExpressionMode(messagePickerMode))
        setEmojiOpen(previousOpen => !previousOpen)
    }

    useEffect(() => {
        if (!mentionOpen) return
        if (mentionSuggestions.length === 0) {
            setMentionActiveIndex(0)
            return
        }
        if (mentionActiveIndex >= mentionSuggestions.length) {
            setMentionActiveIndex(0)
        }
    }, [mentionActiveIndex, mentionOpen, mentionSuggestions.length])

    useEffect(() => {
        closeMentionMenu()
        setEmojiOpen(false)
        setReactionPickerMessageId(null)
        setShowJumpToLatest(false)
        pendingReactionBottomAnchorRef.current = false
        if (pendingReactionBottomAnchorTimeoutRef.current != null) {
            window.clearTimeout(pendingReactionBottomAnchorTimeoutRef.current)
            pendingReactionBottomAnchorTimeoutRef.current = null
        }
    }, [activeChannel?.id])

    useEffect(() => () => {
        if (pendingReactionBottomAnchorTimeoutRef.current != null) {
            window.clearTimeout(pendingReactionBottomAnchorTimeoutRef.current)
        }
    }, [])

    useEffect(() => {
        return () => {
            cancelLatestAnchor()
        }
    }, [cancelLatestAnchor])

    useLayoutEffect(() => {
        syncAutoScrollState()
    }, [messages.length, syncAutoScrollState])

    useEffect(() => {
        if (!pinnedOpen) return
        const close = (e: MouseEvent) => {
            if (pinnedDropdownRef.current?.contains(e.target as Node)) return
            // A pinned picture opened in full size is not part of the panel in the page, but belongs to it.
            if ((e.target as Element).closest?.(IMAGE_PREVIEW_SELECTOR)) return
            setPinnedOpen(false)
        }
        // Escape closes the panel like the search panel and returns focus to its button.
        const onKeyDown = (e: globalThis.KeyboardEvent) => {
            if (e.key !== 'Escape' || document.querySelector(IMAGE_PREVIEW_SELECTOR)) return
            setPinnedOpen(false)
            pinnedDropdownRef.current?.querySelector<HTMLButtonElement>('.chat-header-pinned-btn')?.focus()
        }
        document.addEventListener('click', close)
        document.addEventListener('keydown', onKeyDown)
        return () => {
            document.removeEventListener('click', close)
            document.removeEventListener('keydown', onKeyDown)
        }
    }, [pinnedOpen])

    const closeSearch = useCallback(() => {
        restoreSearchFocusRef.current = true
        onSearchChange?.('')
        setSearchOpen(false)
    }, [onSearchChange])

    useLayoutEffect(() => {
        if (searchOpen || !restoreSearchFocusRef.current) return
        restoreSearchFocusRef.current = false
        if (isCurrentViewActive) searchTriggerRef.current?.focus()
    }, [isCurrentViewActive, searchOpen])

    useEffect(() => {
        if (!searchOpen) return
        const onKeyDown = (e: globalThis.KeyboardEvent) => {
            if (e.key !== 'Escape') return
            closeSearch()
        }
        document.addEventListener('keydown', onKeyDown)
        return () => {
            document.removeEventListener('keydown', onKeyDown)
        }
    }, [closeSearch, searchOpen])

    useEffect(() => {
        if (!onSearchChange) return
        const onKeyDown = (e: globalThis.KeyboardEvent) => {
            const target = e.target as HTMLElement | null
            const isFindShortcut = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f'
            if (!isFindShortcut) return
            if (target && searchDropdownRef.current?.contains(target)) return
            e.preventDefault()
            setPinnedOpen(false)
            setSearchOpen(true)
            requestAnimationFrame(() => searchInputRef.current?.focus())
        }
        document.addEventListener('keydown', onKeyDown)
        return () => document.removeEventListener('keydown', onKeyDown)
    }, [onSearchChange])

    useEffect(() => {
        if (!emojiOpen) return
        const syncPosition = () => {
            const button = emojiPickerAnchorRef.current
            if (!button) return
            const chatAreaRect = chatAreaRef.current?.getBoundingClientRect()
            const messageInputRect = messageInputWrapperRef.current?.getBoundingClientRect()
            const rect = button.getBoundingClientRect()
            const viewportPadding = 16
            const containerPadding = 8
            const minLeft = Math.max(
                viewportPadding,
                (chatAreaRect?.left ?? viewportPadding) + containerPadding
            )
            const maxRight = Math.min(
                window.innerWidth - viewportPadding,
                (chatAreaRect?.right ?? (window.innerWidth - viewportPadding)) - containerPadding
            )
            const minTop = Math.max(
                viewportPadding,
                (chatAreaRect?.top ?? viewportPadding) + containerPadding
            )
            const maxBottom = Math.min(
                window.innerHeight - viewportPadding,
                (chatAreaRect?.bottom ?? (window.innerHeight - viewportPadding)) - containerPadding
            )
            const inputSafeTop = messageInputRect ? messageInputRect.top : maxBottom
            const boundedBottom = Math.min(maxBottom, inputSafeTop)
            const pickerWidth = Math.min(420, Math.max(0, maxRight - minLeft))
            const pickerHeight = Math.min(440, Math.max(0, boundedBottom - minTop))

            const maxLeft = Math.max(minLeft, maxRight - pickerWidth)
            const preferredLeft = rect.right - pickerWidth
            const left = Math.max(minLeft, Math.min(preferredLeft, maxLeft))

            const maxTop = Math.max(minTop, boundedBottom - pickerHeight)
            const preferredTop = inputSafeTop - pickerHeight
            const top = Math.max(minTop, Math.min(preferredTop, maxTop))
            setEmojiPickerPosition({ top, left, width: pickerWidth, height: pickerHeight })
        }
        const close = (e: MouseEvent) => {
            if (emojiPickerRef.current?.contains(e.target as Node)) return
            if (emojiPickerAnchorRef.current?.contains(e.target as Node)) return
            setEmojiOpen(false)
        }
        const onKeyDown = (e: globalThis.KeyboardEvent) => {
            if (e.key !== 'Escape') return
            setEmojiOpen(false)
            emojiPickerAnchorRef.current?.focus({ preventScroll: true })
        }
        syncPosition()
        document.addEventListener('click', close)
        document.addEventListener('keydown', onKeyDown)
        window.addEventListener('resize', syncPosition)
        window.addEventListener('scroll', syncPosition, true)
        const resizeObserver = typeof ResizeObserver !== 'undefined'
            ? new ResizeObserver(() => {
                syncPosition()
            })
            : null
        if (resizeObserver && emojiPickerRef.current) {
            resizeObserver.observe(emojiPickerRef.current)
        }
        return () => {
            document.removeEventListener('click', close)
            document.removeEventListener('keydown', onKeyDown)
            window.removeEventListener('resize', syncPosition)
            window.removeEventListener('scroll', syncPosition, true)
            resizeObserver?.disconnect()
        }
    }, [emojiOpen, messagePickerMode])


    useEffect(() => {
        if (!reactionPickerMessageId) return
        const syncReactionPickerPosition = () => {
            const anchor = reactionPickerAnchorRef.current
            if (!anchor) return
            const chatAreaRect = chatAreaRef.current?.getBoundingClientRect()
            const anchorRect = anchor.getBoundingClientRect()
            const pickerWidth = 240
            const pickerHeight = reactionPickerRef.current?.getBoundingClientRect().height ?? 280
            const viewportPadding = 12
            const containerPadding = 8
            const minLeft = Math.max(
                viewportPadding,
                (chatAreaRect?.left ?? viewportPadding) + containerPadding
            )
            const maxRight = Math.min(
                window.innerWidth - viewportPadding,
                (chatAreaRect?.right ?? (window.innerWidth - viewportPadding)) - containerPadding
            )
            const minTop = Math.max(
                viewportPadding,
                (chatAreaRect?.top ?? viewportPadding) + containerPadding
            )
            const maxBottom = Math.min(
                window.innerHeight - viewportPadding,
                (chatAreaRect?.bottom ?? (window.innerHeight - viewportPadding)) - containerPadding
            )
            const maxLeft = Math.max(minLeft, maxRight - pickerWidth)
            const preferredLeft = anchorRect.right - pickerWidth
            const left = Math.max(minLeft, Math.min(preferredLeft, maxLeft))
            const preferredAbove = anchorRect.top - pickerHeight - 8
            const preferredBelow = anchorRect.bottom + 8
            const canFitAbove = preferredAbove >= minTop
            const canFitBelow = preferredBelow + pickerHeight <= maxBottom + pickerHeight
            const top = canFitAbove
                ? preferredAbove
                : canFitBelow
                    ? Math.min(preferredBelow, maxBottom - pickerHeight)
                    : Math.max(minTop, Math.min(preferredAbove, maxBottom - pickerHeight))
            setReactionPickerPosition({ top, left })
        }
        const close = (e: MouseEvent) => {
            if (reactionPickerRef.current?.contains(e.target as Node)) return
            if (reactionPickerAnchorRef.current?.contains(e.target as Node)) return
            setReactionPickerMessageId(null)
            reactionPickerAnchorRef.current = null
        }
        const onKeyDown = (e: globalThis.KeyboardEvent) => {
            if (e.key !== 'Escape') return
            setReactionPickerMessageId(null)
            reactionPickerAnchorRef.current = null
        }
        syncReactionPickerPosition()
        document.addEventListener('click', close)
        document.addEventListener('keydown', onKeyDown)
        window.addEventListener('resize', syncReactionPickerPosition)
        window.addEventListener('scroll', syncReactionPickerPosition, true)
        const resizeObserver = typeof ResizeObserver !== 'undefined'
            ? new ResizeObserver(() => {
                syncReactionPickerPosition()
            })
            : null
        if (resizeObserver && reactionPickerRef.current) {
            resizeObserver.observe(reactionPickerRef.current)
        }
        return () => {
            document.removeEventListener('click', close)
            document.removeEventListener('keydown', onKeyDown)
            window.removeEventListener('resize', syncReactionPickerPosition)
            window.removeEventListener('scroll', syncReactionPickerPosition, true)
            resizeObserver?.disconnect()
        }
    }, [reactionPickerMessageId])

    useEffect(() => {
        if (typeof window === 'undefined') return
        const onResize = () => {
            setUseCompactMobileTimestamp(window.innerWidth <= 520)
            setUseMobileMessageLayout(window.innerWidth <= COMPACT_LAYOUT_MAX_WIDTH)
        }
        onResize()
        window.addEventListener('resize', onResize)
        return () => window.removeEventListener('resize', onResize)
    }, [])

    const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
        if (!canSendMessages) return
        const dt = e.clipboardData
        if (!dt) return
        const files: File[] = []
        if (dt.files) {
            for (let i = 0; i < dt.files.length; i++) files.push(dt.files[i])
        }
        if (files.length === 0 && dt.items) {
            for (let i = 0; i < dt.items.length; i++) {
                const item = dt.items[i]
                if (item.kind === 'file') {
                    const file = item.getAsFile()
                    if (file) files.push(file)
                }
            }
        }
        if (files.length === 0) return
        e.preventDefault()
        const dataTransfer = new DataTransfer()
        files.forEach((f) => dataTransfer.items.add(f))
        onPickAttachments(dataTransfer.files)
    }

    const toggleGifFavorite = useCallback((url: string) => {
        const next = toggleFavoriteGif(savedGifOption(url))
        setFavoriteGifUrls(new Set(next.map((gif) => gif.url)))
    }, [])

    const renderMessageWithMentions = (content: string) => {
        const { text, gifUrls, stickerUrls } = extractEmbeddedMediaMarkdown(content)
        const rendered = renderMarkdownNodes(parseMessageMarkdown(text), 'md')
        if (gifUrls.length === 0 && stickerUrls.length === 0) return rendered
        return renderWithEmbeddedMedia(rendered, gifUrls, stickerUrls)
    }

    // Formatting comes from a parsed node tree rendered as React elements, never as HTML.
    const renderMarkdownNodes = (nodes: MarkdownNode[], keyPrefix: string): ReactNode[] => nodes.map((node, index) => {
        const key = `${keyPrefix}-${index}`
        switch (node.type) {
            case 'text':
                return <Fragment key={key}>{renderInlineText(node.text, key)}</Fragment>
            case 'code':
                return <code key={key} className="message-inline-code">{node.text}</code>
            case 'codeBlock':
                return <pre key={key} className="message-code-block"><code>{node.text}</code></pre>
            case 'bold':
                return <strong key={key}>{renderMarkdownNodes(node.children, key)}</strong>
            case 'italic':
                return <em key={key}>{renderMarkdownNodes(node.children, key)}</em>
            case 'strike':
                return <s key={key}>{renderMarkdownNodes(node.children, key)}</s>
        }
    })

    const renderInlineText = (text: string, keyPrefix: string) => {
        const parts = text.split(MENTION_OR_LINK)
        return parts.map((part, partIndex) => {
            const idx = `${keyPrefix}-${partIndex}`
            if (!part) return null
            if (part === '@all') {
                if (isDm) return <span key={idx}>{part}</span>
                return <span key={idx} className="mention-pill mention-pill-all">{part}</span>
            }
            if (part === '@everyone') {
                return <span key={idx}>{part}</span>
            }
            if (part.startsWith('http://') || part.startsWith('https://')) {
                const link = linkInText(part)
                const openLink = (e: ReactMouseEvent<HTMLAnchorElement>) => {
                    e.preventDefault()
                    openMessageLink(link, e.currentTarget)
                }
                return (
                    <Fragment key={idx}>
                        <a
                            href={link}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                            className="chat-link"
                            onClick={openLink}
                            // A browser opens a middle click in a new tab; the desktop app has none.
                            onAuxClick={(e) => { if (isTauri() && e.button === 1) openLink(e) }}
                        >
                            {link}
                        </a>
                        {part.slice(link.length)}
                    </Fragment>
                )
            }
            if (part.startsWith('@')) {
                const username = part.slice(1).toLowerCase()
                const isValid = mentionUsers.some((u) => u.username.toLowerCase() === username)
                if (isValid) {
                    return <span key={idx} className="mention-pill">{part}</span>
                }
                return <span key={idx}>{part}</span>
            }
            return <span key={idx}>{part}</span>
        })
    }

    const renderWithEmbeddedMedia = (rendered: ReactNode, gifUrls: string[], stickerUrls: string[]) => {
        return (
            <>
                {rendered}
                {stickerUrls.length > 0 && (
                    <div className="chat-inline-gif-list">
                        {stickerUrls.map((url, index) => {
                            return (
                                <div
                                    key={`${url}-${index}`}
                                    className="chat-inline-gif-link chat-inline-sticker-link"
                                    onClickCapture={(event) => {
                                        event.preventDefault()
                                        event.stopPropagation()
                                    }}
                                >
                                    <InlineMediaImage src={url} alt={t('Sticker preview')} className="chat-inline-sticker" />
                                </div>
                            )
                        })}
                    </div>
                )}
                {gifUrls.length > 0 && (
                    <div className="chat-inline-gif-list">
                        {gifUrls.map((url, index) => {
                            return (
                                <div
                                    key={`${url}-${index}`}
                                    className="chat-inline-gif-link"
                                >
                                    <InlineMediaImage src={url} alt={t('GIF preview')} className="chat-inline-gif" />
                                    <button
                                        type="button"
                                        className={`chat-inline-gif-favorite${favoriteGifUrls.has(url) ? ' is-favorited' : ''}`}
                                        title={favoriteGifUrls.has(url) ? t('Remove GIF from favorites') : t('Add GIF to favorites')}
                                        aria-label={favoriteGifUrls.has(url) ? t('Remove GIF from favorites') : t('Add GIF to favorites')}
                                        onClick={(event) => {
                                            event.preventDefault()
                                            event.stopPropagation()
                                            toggleGifFavorite(url)
                                        }}
                                    >
                                        <Star size={14} fill={favoriteGifUrls.has(url) ? 'currentColor' : 'none'} />
                                    </button>
                                </div>
                            )
                        })}
                    </div>
                )}
            </>
        )
    }

    const goToMessage = (messageId: string) => {
        if (onGoToSearchResult) onGoToSearchResult(messageId)
        else scrollToMessageId(messageId)
    }

    const renderMessageContent = (message: UiMessage) => {
        const { content, reply_to: reply } = message
        // Clients before 1.0.0 wrote the quote into the text; it stays plain text.
        const parsed = reply ? null : parseReplyContent(content)
        if (parsed) {
            return (
                <div className="message-reply-block">
                    <div className="message-reply-quote">
                        <span className="message-reply-quote-label">{t('Reply to @')}{parsed.replyUsername}</span>
                        <span className="message-reply-quote-text">{parsed.replyQuote}</span>
                    </div>
                    {parsed.replyBody ? <div className="message-reply-body">{renderMessageWithMentions(parsed.replyBody)}</div> : null}
                </div>
            )
        }
        const emojiOnlyCount = getEmojiOnlyCount(content)
        const text = (
            <div className={`message-text${emojiOnlyCount > 0 ? ` message-text--emoji-only message-text--emoji-count-${emojiOnlyCount}` : ''}`}>
                {renderMessageWithMentions(content)}
            </div>
        )
        if (!reply) return text
        return (
            <div className="message-reply-block">
                <MessageReplyQuote reply={reply} isLoading={!!reply.id && searchJumpingMessageId === reply.id} onGoToMessage={goToMessage} />
                {content.trim() ? text : null}
            </div>
        )
    }

    if (!activeChannel) {
        return (
            <div className="chat-area">
                {loading ? (
                    <div className="chat-loading-state chat-loading-state--centered" aria-hidden="true">
                        <div className="chat-loading-bubble" />
                        <div className="chat-loading-bubble short" />
                        <div className="chat-loading-bubble" />
                    </div>
                ) : (
                    <div className="core-landing">
                        <h2>{t('Welcome to Voxpery')}</h2>
                        <p>{t('Simple communication focused on what matters most.')}</p>
                        {!!emptyStateActions?.length && (
                            <div className="core-landing-actions">
                                {emptyStateActions.map((action) => (
                                    <button
                                        key={action.label}
                                        type="button"
                                        className={`home-onboarding-btn ${action.variant === 'secondary' ? 'home-onboarding-btn--secondary' : ''}`}
                                        onClick={action.onClick}
                                    >
                                        {action.label}
                                    </button>
                                ))}
                            </div>
                        )}
                        <div className="core-pillars">
                            <div className="core-pillar">
                                <div className="core-pillar-title">{t('Messaging')}</div>
                                <div className="core-pillar-desc">{t('Fast channel chat and direct conversation flow.')}</div>
                            </div>
                            <div className="core-pillar">
                                <div className="core-pillar-title">{t('Voice Chat')}</div>
                                <div className="core-pillar-desc">{t('Low-latency voice with clean controls.')}</div>
                            </div>
                            <div className="core-pillar">
                                <div className="core-pillar-title">{t('Screen Sharing')}</div>
                                <div className="core-pillar-desc">{t('Share your screen in voice rooms when needed.')}</div>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        )
    }

    if (activeChannel.channel_type === 'voice') {
        return (
            <div className="chat-area">
                <div className="chat-header">
                    {onOpenChannelList && (
                        <button
                            type="button"
                            className="chat-header-member-btn chat-header-channels-btn"
                            onClick={onOpenChannelList}
                            title={t('Channels')}
                            aria-label={t('Open channel list')}
                        >
                            <ChevronLeft size={20} />
                        </button>
                    )}
                    <span className="channel-hash">
                        <Volume2 size={20} />
                    </span>
                    <div className="channel-header-copy">
                        <h1 className="channel-title">{activeChannel.name}</h1>
                        {activeChannel.description?.trim() && (
                            <>
                                <span className="channel-description-separator" aria-hidden="true" />
                                <span className="channel-description">{activeChannel.description.trim()}</span>
                            </>
                        )}
                    </div>
                    {showMemberSheetButton && onOpenMemberSheet && (
                        <div className="chat-header-right">
                            <button
                                type="button"
                                className="chat-header-member-btn"
                                onClick={onOpenMemberSheet}
                                title={memberButtonLabel}
                                aria-label={memberButtonLabel}
                                aria-pressed={memberPanelOpen}
                            >
                                <Users size={17} />
                            </button>
                        </div>
                    )}
                </div>
                <div className="voice-focus-panel voice-focus-panel-stage">
                    {joinedVoiceChannelId !== activeChannel.id && (
                        <div className="voice-channel-idle">
                            <Volume2 size={36} aria-hidden="true" />
                            <h2>{voiceParticipantCount === 0 ? t('No one is here yet') : t('{{voiceParticipantCount}} in voice', { voiceParticipantCount })}</h2>
                            {joiningVoiceChannelId === activeChannel.id ? (
                                <p role="status">
                                    {t('Connecting to {{name}}…', { name: activeChannel.name })}
                                    {voiceJoinStage && <span className="voice-channel-idle-stage"> {VOICE_JOIN_STAGE_TEXT[voiceJoinStage]}</span>}
                                </p>
                            ) : voiceJoinFailedChannelId === activeChannel.id ? (
                                <p role="alert">{t('Could not connect to {{name}}. Check your connection and try again.', { name: activeChannel.name })}</p>
                            ) : (
                                <p>{voiceParticipantCount === 0 ? t('Join {{name}} to start a conversation.', { name: activeChannel.name }) : t('Join {{name}} to talk with them.', { name: activeChannel.name })}</p>
                            )}
                            {voiceElsewhereChannelId && (
                                <p className="voice-channel-idle-elsewhere" role="status">
                                    {voiceElsewhereChannelId === activeChannel.id
                                        ? t('You are in this channel on another device. Join here to move your call to this device.')
                                        : t('You are in voice on another device. Joining here moves your call to this device.')}
                                </p>
                            )}
                            {joiningVoiceChannelId === activeChannel.id ? (
                                // A join that takes too long can be stopped here, not only from the call bar.
                                <button
                                    type="button"
                                    className="btn btn-secondary"
                                    aria-label={t('Cancel joining {{name}}', { name: activeChannel.name })}
                                    onClick={cancelVoiceJoinFromNavigation}
                                >
                                    {t('Cancel')}
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    className="btn btn-primary"
                                    disabled={!!joiningVoiceChannelId}
                                    onClick={() => { void joinVoiceChannelFromNavigation(activeChannel.id) }}
                                >
                                    {voiceJoinFailedChannelId === activeChannel.id
                                        ? t('Try again')
                                        : voiceElsewhereChannelId ? t('Join here') : t('Join voice')}
                                </button>
                            )}
                        </div>
                    )}
                </div>
            </div>
        )
    }

    return (
        <div className={`chat-area${showSearchPanel ? ' chat-area--search-panel' : ''}`} ref={chatAreaRef}>
            <ChatHeader
              activeChannel={activeChannel}
              applySearchFilter={applySearchFilter}
              closeSearch={closeSearch}
              formatPinnedDate={formatPinnedDate}
              headerActions={headerActions}
              isDm={isDm}
              isGroupDm={isGroupDm}
              memberButtonLabel={memberButtonLabel}
              memberPanelOpen={memberPanelOpen}
              onGoToPinnedMessage={onGoToPinnedMessage}
              onOpenChannelList={onOpenChannelList}
              channelListLabel={channelListLabel}
              onOpenMemberSheet={onOpenMemberSheet}
              onPinMessage={onPinMessage}
              onSearchChange={onSearchChange}
              onUnpinMessage={onUnpinMessage}
              pinnedDropdownRef={pinnedDropdownRef}
              pinnedJumpLoadingId={pinnedJumpLoadingId}
              pinnedMessages={pinnedMessages}
              pinnedOpen={pinnedOpen}
              scrollToMessageId={scrollToMessageId}
              searchDropdownRef={searchDropdownRef}
              searchHelpRef={searchHelpRef}
              searchInputRef={searchInputRef}
              searchOpen={searchOpen}
              searchQuery={searchQuery}
              searchTriggerRef={searchTriggerRef}
              setPinnedOpen={setPinnedOpen}
              setSearchOpen={setSearchOpen}
              showMemberSheetButton={showMemberSheetButton}
            />

            {topContent}

            {showSearchPanel && (
                <MessageSearchPanel
                    query={searchQuery}
                    results={searchResults ?? null}
                    error={searchError}
                    onRetry={onRetrySearch}
                    scopeLabel={searchScopeLabel}
                    jumpingMessageId={searchJumpingMessageId}
                    onClose={closeSearch}
                    onGoToMessage={(messageId) => {
                        if (window.matchMedia(COMPACT_LAYOUT_MEDIA_QUERY).matches) closeSearch()
                        goToMessage(messageId)
                    }}
                />
            )}

            <div
                className="chat-messages chat-messages-virtual"
                onPointerDownCapture={() => { selectionBeforePressRef.current = !(window.getSelection()?.isCollapsed ?? true) }}
                ref={setMessagesScrollRef}
                onWheel={handleWheelScrollIntent}
                onPointerDown={handlePointerDownScrollIntent}
                onTouchStart={handleTouchStart}
                onTouchMove={handleTouchMoveScrollIntent}
                onScroll={handleMessagesScroll}
                onKeyDown={handleScrollKeyIntent}
                tabIndex={0}
                aria-label={t('Conversation messages')}
            >
                {hasMoreOlder && messages.length > 0 && (
                    <div className="chat-load-older" aria-live="polite">
                        {loadingOlder ? t('Loading older messages…') : (
                            <button type="button" className="chat-load-older-btn" onClick={startOlderMessagesLoad}>
                                {t('Load older messages')}
                            </button>
                        )}
                    </div>
                )}
                {/* The keys matter: the virtualizer writes the list height into its own element, which
                    React must not reuse for the other states. */}
                {loading ? (
                    <div key="loading" className="chat-loading-state" aria-hidden="true">
                        <div className="chat-loading-bubble" />
                        <div className="chat-loading-bubble short" />
                        <div className="chat-loading-bubble" />
                    </div>
                ) : messages.length === 0 && isSearching ? (
                    <div key="no-results" className="welcome-screen" role="status">
                        <Search size={32} aria-hidden />
                        <h2>{t('No messages found')}</h2>
                        <p>{t('Try another search or remove a filter.')}</p>
                    </div>
                ) : messages.length === 0 ? (
                    <div key="welcome" className="welcome-screen">
                        <div className="welcome-icon">
                            {isDm ? (isGroupDm ? <Users size={36} aria-hidden="true" /> : <AtSign size={36} aria-hidden="true" />) : <Hash size={36} />}
                        </div>
                        <h2>{emptyStateTitle ?? t('Welcome to #{{name}}!', { name: activeChannel.name })}</h2>
                        <p>{emptyStateDescription ?? activeChannel.description?.trim() ?? t('This is the beginning of the channel. Start the conversation!')}</p>
                        {emptyStateActions && emptyStateActions.length > 0 && (
                            <div className="welcome-screen-actions">
                                {emptyStateActions.map((action) => (
                                    <button
                                        key={action.label}
                                        type="button"
                                        className={`home-onboarding-btn ${action.variant === 'secondary' ? 'home-onboarding-btn--secondary' : ''}`}
                                        onClick={action.onClick}
                                    >
                                        {action.label}
                                    </button>
                                ))}
                            </div>
                        )}
                        {/* An empty conversation has no message list, so its typing line goes here. */}
                        {typingIndicatorLabel && <div className="typing-indicator">{typingIndicatorLabel}</div>}
                    </div>
                ) : (
                    <div
                        key="messages"
                        ref={setVirtualListSpacer}
                        className="virtual-list-spacer"
                    >
                        {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                            const isTypingRow = typingIndicatorLabel && virtualRow.index === messages.length
                            if (isTypingRow) {
                                return (
                                    <div
                                        key="typing-row"
                                        data-index={virtualRow.index}
                                        ref={rowVirtualizer.measureElement}
                                        className="virtual-list-item"
                                    >
                                        <div className="typing-indicator">{typingIndicatorLabel}</div>
                                    </div>
                                )
                            }
                            const msg = messages[virtualRow.index]
                            const showDayDivider = isNewMessageDay(virtualRow.index)
                            const showUnreadDivider = firstUnreadIndex >= 0 && virtualRow.index === firstUnreadIndex
                            const isGrouped = isGroupedMessage(virtualRow.index)
                            const messageInlineActions = !msg.clientId ? (
                                <MessageInlineActions
                                    messageId={msg.id}
                                    currentUserId={currentUserId}
                                    authorUserId={msg.author?.user_id}
                                    canModerate={canModerate}
                                    canReact={!!onToggleReaction}
                                    reactionPickerOpen={reactionPickerMessageId === msg.id}
                                    onToggleReactionPicker={(messageId, anchorEl) => {
                                        armReactionBottomAnchor()
                                        reactionPickerAnchorRef.current = anchorEl
                                        setReactionPickerMessageId((prev) => (prev === messageId ? null : messageId))
                                    }}
                                    canPin={!!(onPinMessage || onUnpinMessage)}
                                    isPinned={pinnedMessageIds.has(msg.id)}
                                    onPin={onPinMessage}
                                    onUnpin={onUnpinMessage}
                                    onReply={onReplyToMessage ? () => {
                                        onReplyToMessage(msg)
                                        setTimeout(() => textareaRef.current?.focus(), 0)
                                    } : undefined}
                                    onReport={msg.author?.user_id !== currentUserId && onReportMessage ? () => onReportMessage(msg) : undefined}
                                    onEdit={msg.author?.user_id === currentUserId && canStartEditing ? () => startEditing(msg) : undefined}
                                    onDelete={onDeleteMessage ? () => onDeleteMessage(msg.id) : undefined}
                                    onCopyText={messageCopyText(msg.content) ? () => copyToClipboard(messageCopyText(msg.content), t('Message text copied')) : undefined}
                                    onCopyLink={!isDm && activeChannel.server_id && !msg.clientId
                                        ? () => copyToClipboard(conversationLink({ serverId: activeChannel.server_id, channelId: activeChannel.id, messageId: msg.id }), t('Message link copied'))
                                        : undefined}
                                    onMarkUnread={onMarkUnread && !msg.clientId ? () => markUnreadFrom(msg.id) : undefined}
                                    contextAnchor={messageMenu?.messageId === msg.id ? messageMenu.anchor : null}
                                    onContextMenuClose={() => setMessageMenu(null)}
                                    onQuickReaction={onToggleReaction ? (emoji) => {
                                        const reacted = !!msg.reactions?.find((reaction) => reaction.emoji === emoji)?.reacted
                                        toggleReactionPreservingBottomAnchor(msg.id, emoji, reacted)
                                    } : undefined}
                                />
                            ) : null
                            const failedState = msg.clientStatus === 'failed' ? (
                                <span className="message-send-state is-failed">{t('Failed')}</span>
                            ) : null
                            return (
                                <div
                                    key={msg.id}
                                    data-index={virtualRow.index}
                                    data-message-id={msg.id}
                                    onContextMenu={(event) => openMessageMenu(event, msg)}
                                    ref={rowVirtualizer.measureElement}
                                    className={`virtual-list-item ${virtualRow.index === 0 ? 'virtual-list-item-first' : ''}`}
                                >
                                    {showDayDivider && (
                                        <div className="message-day-divider" aria-label={t('Messages from {{value}}', { value: formatDayDivider(msg.created_at) })}>
                                            <span>{formatDayDivider(msg.created_at)}</span>
                                        </div>
                                    )}
                                    {showUnreadDivider && (
                                        <div className="message-unread-divider" aria-label={t('New unread messages')}>
                                            <span>{t('New messages')}</span>
                                        </div>
                                    )}
                                    <div className={`message${isGrouped ? ' message-compact' : ''}${highlightedMessageId === msg.id ? ' message-highlight-jump' : ''}`}>
                                        <div
                                            className="message-avatar"
                                            aria-hidden={isGrouped ? 'true' : undefined}
                                            role={isGrouped ? undefined : 'button'}
                                            tabIndex={isGrouped ? undefined : 0}
                                            aria-label={isGrouped ? undefined : t('View profile for {{username}}', { username: msg.author.username })}
                                            onClick={() => { if (!isGrouped) openProfile({ ...msg.author, role: '' }, authorPlace(msg.author.user_id)) }}
                                            onKeyDown={(event) => {
                                                if (!isGrouped && (event.key === 'Enter' || event.key === ' ')) {
                                                    event.preventDefault()
                                                    openProfile({ ...msg.author, role: '' }, authorPlace(msg.author.user_id))
                                                }
                                            }}
                                        >
                                            {!isGrouped && (
                                                getAuthorAvatarUrl(msg.author || {}) ? (
                                                    <AvatarImage url={getAuthorAvatarUrl(msg.author || {})} playOnHoverOf=".message" />
                                                ) : (
                                                    getInitial(msg.author?.username ?? '?')
                                                )
                                            )}
                                        </div>
                                        <div className="message-content">
                                            {isGrouped && messageInlineActions}
                                            {!isGrouped && (
                                                <div className="message-header">
                                                    <button
                                                        type="button"
                                                        className="message-author"
                                                        onClick={() => openProfile({ ...msg.author, role: '' }, authorPlace(msg.author.user_id))}
                                                        style={msg.author.role_color ? { color: readableTextColor(msg.author.role_color) } : undefined}
                                                    >
                                                        {msg.author.username}
                                                    </button>
                                                    <span className="message-timestamp" title={formatDate(msg.created_at)}>
                                                        {formatMessageTimestamp(msg.created_at)}
                                                    </span>
                                                    {msg.edited_at && <span className="message-edited" title={t('Edited')}>{t('(edited)')}</span>}
                                                    {messageInlineActions}
                                                    {failedState}
                                                </div>
                                                )}
                                            {editingMessageId === msg.id ? (
                                                <div className="dm-edit-row">
                                                    <AutoGrowTextarea
                                                        className="home-search"
                                                        aria-label={t('Edit message')}
                                                        autoFocus
                                                        value={editingContent}
                                                        onChange={(e) => onEditingContentChange?.(truncateMessage(e.target.value, MESSAGE_MAX_CHARACTERS))}
                                                        onKeyDown={(e) => {
                                                            if (e.nativeEvent.isComposing) return
                                                            if (e.key === 'Enter' && !e.shiftKey) {
                                                                e.preventDefault()
                                                                if (hasVisibleText(editingContent)) onSaveEdit?.()
                                                            }
                                                            if (e.key === 'Escape') {
                                                                e.preventDefault()
                                                                onCancelEdit?.()
                                                            }
                                                        }}
                                                    />
                                                    {MESSAGE_MAX_CHARACTERS - countMessageCharacters(editingContent) <= MESSAGE_COUNTER_THRESHOLD && (() => {
                                                        const left = MESSAGE_MAX_CHARACTERS - countMessageCharacters(editingContent)
                                                        return (
                                                            <span className={`message-character-count${left <= 0 ? ' is-at-limit' : ''}`} aria-label={t('Characters remaining')}>{left}</span>
                                                        )
                                                    })()}
                                                    <div className="message-edit-actions">
                                                        <button type="button" className="message-menu-btn dm-msg-btn" onClick={onSaveEdit} title={t('Save')} disabled={!hasVisibleText(editingContent)}>
                                                            <Save size={14} />{' '}{t('Save')}
                                                        </button>
                                                        <button type="button" className="message-menu-btn dm-msg-btn" onClick={onCancelEdit} title={t('Cancel')}>
                                                            <X size={14} />{' '}{t('Cancel')}
                                                        </button>
                                                    </div>
                                                </div>
                                            ) : (
                                                renderMessageContent(msg)
                                            )}
                                            {msg.clientStatus === 'failed' && msg.clientId && (() => {
                                                const failure = describeSendError(msg.clientError)
                                                return (
                                                    <div className="message-retry-row" role="alert">
                                                        {failure.retryable && (
                                                            <button
                                                                type="button"
                                                                className="message-retry-btn"
                                                                aria-label={t('Retry sending this message')}
                                                                onClick={() => {
                                                                    if (!msg.clientId) return
                                                                    onRetryMessage(msg.clientId)
                                                                }}
                                                            >
                                                                {t('Retry')}
                                                            </button>
                                                        )}
                                                        <button
                                                            type="button"
                                                            className="message-retry-btn is-delete"
                                                            aria-label={t('Delete this unsent message')}
                                                            onClick={() => onDeleteMessage?.(msg.id)}
                                                        >
                                                            {t('Delete')}
                                                        </button>
                                                        <span className="message-retry-error">{t(failure.message)}</span>
                                                    </div>
                                                )
                                            })()}
                                            {Array.isArray(msg.attachments) && msg.attachments.length > 0 && (
                                                <div className="dm-attachments">
                                                    {msg.attachments.map((att: Attachment, i: number) => {
                                                        return (
                                                            <AttachmentLink key={`${getAttachmentIdentity(att)}-${i}`} attachment={att} index={i} />
                                                        )
                                                    })}
                                                </div>
                                            )}
                                            {editingMessageId !== msg.id && (
                                                <LinkPreviewCards
                                                    previews={msg.link_previews}
                                                    onOpen={openMessageLink}
                                                    onRemove={onRemoveLinkPreviews && msg.author?.user_id === currentUserId
                                                        ? () => onRemoveLinkPreviews(msg.id)
                                                        : undefined}
                                                />
                                            )}
                                            {Array.isArray(msg.reactions) && msg.reactions.length > 0 && (
                                                <div className="message-reactions">
                                                    {msg.reactions.map((reaction) => (
                                                        <ReactionButton
                                                            key={`${msg.id}-${reaction.emoji}`}
                                                            reaction={reaction}
                                                            disabled={!onToggleReaction}
                                                            onToggle={() => toggleReactionPreservingBottomAnchor(msg.id, reaction.emoji, !!reaction.reacted)}
                                                        />
                                                    ))}
                                                </div>
                                            )}
                                            {isDm && msg.author?.user_id === currentUserId && isSeenMessage(msg.id) && (
                                                <div className="dm-seen">{t('Seen')}</div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            )
                        })}
                    </div>
                )}
                {isHistoricalView && onLoadNewer && messages.length > 0 && !loading && (
                    <div className="chat-load-older" aria-live="polite">
                        {loadingNewer ? t('Loading newer messages…') : (
                            <button type="button" className="chat-load-older-btn" onClick={onLoadNewer}>
                                {t('Load newer messages')}
                            </button>
                        )}
                    </div>
                )}
            </div>

            <ChatComposer
              activeChannel={activeChannel}
              applyMention={applyMention}
              attachmentInputRef={attachmentInputRef}
              canSendMessages={canSendMessages}
              closeMentionMenu={closeMentionMenu}
              composerBlockedMessage={composerBlockedMessage}
              draftAttachments={draftAttachments}
              emojiOpen={emojiOpen}
              emojiPickerAnchorRef={emojiPickerAnchorRef}
              emojiPickerPosition={emojiPickerPosition}
              emojiPickerRef={emojiPickerRef}
              handleInputChange={handleInputChange}
              handleKeyDown={handleKeyDown}
              handlePaste={handlePaste}
              inputWasShortened={inputWasShortened}
              insertEmoji={insertEmoji}
              isDm={isDm}
              isGroupDm={isGroupDm}
              mentionActiveIndex={mentionActiveIndex}
              mentionOpen={mentionOpen}
              mentionSuggestions={mentionSuggestions}
              messageInput={messageInput}
              messageInputWrapperRef={messageInputWrapperRef}
              messagePickerMode={messagePickerMode}
              newWhileReadingCount={isHistoricalView ? newSinceHistoricalCount : newWhileReadingCount}
              olderMessagesAnchorRef={olderMessagesAnchorRef}
              onCancelReply={onCancelReply}
              onPickAttachments={onPickAttachments}
              onRemoveAttachment={onRemoveAttachment}
              onRetryAttachment={onRetryAttachment}
              onReturnToLatest={onReturnToLatest}
              preservingOlderMessagesRef={preservingOlderMessagesRef}
              remainingCharacters={remainingCharacters}
              replyingTo={replyingTo}
              returningToLatest={returningToLatest}
              setEmojiOpen={setEmojiOpen}
              setMessagePickerMode={setMessagePickerMode}
              shouldAutoScrollRef={shouldAutoScrollRef}
              showJumpToLatest={showJumpToLatest}
              snapToBottom={snapToBottom}
              submitMessage={submitMessage}
              syncMentionMenu={syncMentionMenu}
              textareaRef={textareaRef}
              toggleMessagePicker={toggleMessagePicker}
              useCompactMobileTimestamp={useCompactMobileTimestamp}
              userReadingHistoryRef={userReadingHistoryRef}
              userScrollIntentUntilRef={userScrollIntentUntilRef}
            />
            {reactionPickerMessageId && reactionPickerPosition && onToggleReaction && createPortal(
                <div
                    ref={reactionPickerRef}
                    className="message-reaction-picker message-reaction-picker-portal"
                    style={{
                        top: reactionPickerPosition.top,
                        left: reactionPickerPosition.left,
                    }}
                    onClick={(e) => e.stopPropagation()}
                >
                    <EmojiPicker
                        compact
                        reactionMode
                        onSelect={(emoji) => {
                            toggleReactionPreservingBottomAnchor(reactionPickerMessageId, emoji, false)
                            setReactionPickerMessageId(null)
                            reactionPickerAnchorRef.current = null
                        }}
                    />
                </div>,
                document.body
            )}
            {clickedLink && createPortal(
                <div className="modal-overlay" onClick={() => setClickedLink(null)}>
                    <div ref={clickedLinkDialogRef} className="modal confirm-modal external-link-warning" role="dialog" aria-modal="true" aria-labelledby="external-link-warning-title" onClick={(e) => e.stopPropagation()}>
                        <h2 id="external-link-warning-title">{t('External Link Warning')}</h2>
                        <p>{t('You are about to leave Voxpery. Continue to this address?')}</p>
                        <div className="external-link-warning-url" title={clickedLink}>{clickedLink}</div>
                        <div className="modal-actions">
                            <button type="button" className="btn btn-secondary" onClick={() => setClickedLink(null)}>{t('Cancel')}</button>
                            <button
                                type="button"
                                className="btn btn-primary"
                                onClick={() => {
                                    void openExternalUrl(clickedLink)
                                    setClickedLink(null)
                                }}
                            >
                                {t('Continue')}
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>
    )
}
