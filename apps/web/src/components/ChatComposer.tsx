import { t } from '../i18n'
import { useEffect, useRef, type KeyboardEvent } from 'react'
import type { DraftAttachmentItem } from '../draftAttachments'
import type { Channel } from '../types'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { createPortal } from 'react-dom'
import { Send, Paperclip, X, Smile, ArrowDown, LoaderCircle } from 'lucide-react'
import { hasPendingDraftAttachments } from '../draftAttachments'
import AutoGrowTextarea from './AutoGrowTextarea'
import EmojiPicker from './EmojiPicker'
import CloseOnBack from './CloseOnBack'
import EmojiSuggestMenu from './EmojiSuggestMenu'
import { useEmojiSuggest } from '../hooks/useEmojiSuggest'
import DraftAttachmentCard from './DraftAttachmentCard'
import { setLastExpressionMode } from '../expressionPreferences'
import { hasVisibleText, MESSAGE_COUNTER_THRESHOLD, MESSAGE_MAX_CHARACTERS } from '../messageLength'
import { replySummary, type ReplyTarget } from '../messageReplies'
import PersonAvatar from './PersonAvatar'

/** Stands in for a person's id in the entries that notify everyone. */
export const MASS_MENTION_ID = '__everyone__'

export type MentionUser = {
    user_id: string
    username: string
    avatar_url?: string | null
    status?: string | null
}

export type MessagePickerMode = 'emoji' | 'gif'


interface ChatComposerProps {
  activeChannel: Channel
  applyMention: (member: MentionUser) => void
  attachmentInputRef: RefObject<HTMLInputElement | null>
  canSendMessages: boolean
  closeMentionMenu: () => void
  composerBlockedMessage: string | null
  draftAttachments: DraftAttachmentItem[]
  emojiOpen: boolean
  emojiPickerAnchorRef: RefObject<HTMLButtonElement | null>
  emojiPickerPosition: { top: number; left: number; width: number; height: number; } | null
  emojiPickerRef: RefObject<HTMLDivElement | null>
  handleInputChange: (value: string, cursor: number | null) => void
  handleKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void
  handlePaste: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void
  inputWasShortened: boolean
  insertEmoji: (emoji: string) => void
  isDm: boolean
  isGroupDm: boolean
  mentionActiveIndex: number
  mentionOpen: boolean
  mentionSuggestions: MentionUser[]
  messageInput: string
  messageInputWrapperRef: RefObject<HTMLDivElement | null>
  messagePickerMode: MessagePickerMode
  newWhileReadingCount: number
  olderMessagesAnchorRef: RefObject<{ scrollTop: number; scrollHeight: number; messageId?: string; messageIndex?: number; offsetTop?: number; } | null>
  onCancelReply: (() => void) | undefined
  onPickAttachments: (files: FileList | File[] | null) => void
  onRemoveAttachment: (index: number) => void
  onRetryAttachment: ((localId: string) => void) | undefined
  onReturnToLatest: (() => void) | undefined
  preservingOlderMessagesRef: RefObject<boolean>
  remainingCharacters: number
  replyingTo: ReplyTarget | null | undefined
  returningToLatest: boolean
  setEmojiOpen: Dispatch<SetStateAction<boolean>>
  setMessagePickerMode: Dispatch<SetStateAction<MessagePickerMode>>
  shouldAutoScrollRef: RefObject<boolean>
  showJumpToLatest: boolean
  snapToBottom: (expectedChannelId?: string | null) => false
  submitMessage: (forceContent?: string) => void
  syncMentionMenu: (value: string, cursor: number | null) => void
  textareaRef: RefObject<HTMLTextAreaElement | null>
  toggleMessagePicker: (anchor: HTMLButtonElement) => void
  useCompactMobileTimestamp: boolean
  userReadingHistoryRef: RefObject<boolean>
  userScrollIntentUntilRef: RefObject<number>
}

export default function ChatComposer({
  activeChannel,
  applyMention,
  attachmentInputRef,
  canSendMessages,
  closeMentionMenu,
  composerBlockedMessage,
  draftAttachments,
  emojiOpen,
  emojiPickerAnchorRef,
  emojiPickerPosition,
  emojiPickerRef,
  handleInputChange,
  handleKeyDown,
  handlePaste,
  inputWasShortened,
  insertEmoji,
  isDm,
  isGroupDm,
  mentionActiveIndex,
  mentionOpen,
  mentionSuggestions,
  messageInput,
  messageInputWrapperRef,
  messagePickerMode,
  newWhileReadingCount,
  olderMessagesAnchorRef,
  onCancelReply,
  onPickAttachments,
  onRemoveAttachment,
  onRetryAttachment,
  onReturnToLatest,
  preservingOlderMessagesRef,
  remainingCharacters,
  replyingTo,
  returningToLatest,
  setEmojiOpen,
  setMessagePickerMode,
  shouldAutoScrollRef,
  showJumpToLatest,
  snapToBottom,
  submitMessage,
  syncMentionMenu,
  textareaRef,
  toggleMessagePicker,
  useCompactMobileTimestamp,
  userReadingHistoryRef,
  userScrollIntentUntilRef,
}: ChatComposerProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mentionMenuRef = useRef<HTMLDivElement>(null)
  const emojiSuggest = useEmojiSuggest(messageInput, textareaRef, handleInputChange)
  const mentionListOpen = mentionOpen && mentionSuggestions.length > 0
  const isVoiceChat = activeChannel.channel_type === 'voice'
  const composerLabel = isDm && !isGroupDm
      ? t('Message @{{name}}', { name: activeChannel.name })
      : isDm || isVoiceChat
          ? t('Message {{name}}', { name: activeChannel.name })
          : t('Message #{{name}}', { name: activeChannel.name })

  const blockedText = composerBlockedMessage
      ?? (isVoiceChat
          ? t('You don\'t have permission to send messages in {{name}}', { name: activeChannel.name })
          : t('You don\'t have permission to send messages in #{{name}}', { name: activeChannel.name }))

  // Choosing with the arrow keys can leave the part of the list in view.
  useEffect(() => {
      mentionMenuRef.current?.children[mentionActiveIndex]?.scrollIntoView({ block: 'nearest' })
  }, [mentionActiveIndex])

  // On compact layouts the composer lies over the chat, which leaves room for its current height.
  useEffect(() => {
      const container = containerRef.current
      const chatArea = container?.closest<HTMLElement>('.chat-area')
      if (!container || !chatArea || typeof ResizeObserver === 'undefined') return
      let frame = 0
      const observer = new ResizeObserver(() => {
          cancelAnimationFrame(frame)
          frame = requestAnimationFrame(() => chatArea.style.setProperty('--composer-height', `${container.offsetHeight}px`))
      })
      observer.observe(container)
      return () => {
          observer.disconnect()
          cancelAnimationFrame(frame)
      }
  }, [])

  return (
    <>
      <div className="message-input-container" ref={containerRef}>
          {(showJumpToLatest || onReturnToLatest) && (
              <button
                  type="button"
                  className="chat-jump-to-latest"
                  disabled={returningToLatest}
                  onClick={() => {
                      if (onReturnToLatest) {
                          onReturnToLatest()
                          return
                      }
                      userReadingHistoryRef.current = false
                      userScrollIntentUntilRef.current = 0
                      shouldAutoScrollRef.current = true
                      preservingOlderMessagesRef.current = false
                      olderMessagesAnchorRef.current = null
                      snapToBottom()
                      requestAnimationFrame(() => {
                          snapToBottom()
                      })
                  }}
                  aria-label={newWhileReadingCount > 0
                      ? (newWhileReadingCount === 1 ? t('{{count}} new message, jump to latest', { count: newWhileReadingCount }) : t('{{count}} new messages, jump to latest', { count: newWhileReadingCount }))
                      : t('Jump to latest messages')}
                  title={returningToLatest ? t('Loading latest messages') : t('Jump to latest messages')}
                  aria-busy={returningToLatest}
                  data-new-messages={newWhileReadingCount > 0 ? 'true' : undefined}
              >
                  {returningToLatest ? <LoaderCircle size={20} aria-hidden="true" /> : <ArrowDown size={20} aria-hidden="true" />}
                  {!returningToLatest && newWhileReadingCount > 0 && (
                      <span className="chat-jump-to-latest-label" aria-hidden="true">
                          {newWhileReadingCount === 1
                              ? t('{{count}} new message', { count: 1 })
                              : t('{{count}} new messages', { count: newWhileReadingCount > 99 ? '99+' : newWhileReadingCount })}
                      </span>
                  )}
              </button>
          )}
          {replyingTo && onCancelReply && (
              <div className="message-reply-bar">
                  <span className="message-reply-bar-label">{t('Replying to @')}{replyingTo.author?.username}</span>
                  <span className="message-reply-bar-snippet">{replySummary(replyingTo)}</span>
                  <button type="button" className="message-reply-bar-cancel" onClick={onCancelReply} aria-label={t('Cancel reply')}>
                      <X size={14} />
                  </button>
              </div>
          )}
          {mentionListOpen && (
              <div ref={mentionMenuRef} id="mention-suggestions" className="mention-suggest-menu" role="listbox" aria-label={t('Mention suggestions')}>
                  {mentionSuggestions.map((member, index) => (
                      <button
                          key={`${member.user_id}-${member.username}`}
                          type="button"
                          className={`mention-suggest-item ${index === mentionActiveIndex ? 'active' : ''}`}
                          id={`mention-option-${index}`}
                          role="option"
                          aria-selected={index === mentionActiveIndex}
                          tabIndex={-1}
                          onMouseDown={(e) => {
                              e.preventDefault()
                              applyMention(member)
                          }}
                      >
                          {member.user_id !== MASS_MENTION_ID && (
                              <PersonAvatar username={member.username} avatarUrl={member.avatar_url} status={member.status} playOnHoverOf=".mention-suggest-item" />
                          )}
                          <span className="mention-suggest-name">@{member.username}</span>
                          {member.user_id === MASS_MENTION_ID && (
                              <span className="mention-suggest-hint">{t('Notify everyone')}</span>
                          )}
                      </button>
                  ))}
              </div>
          )}
          {emojiSuggest.open && <EmojiSuggestMenu suggest={emojiSuggest} />}
          {draftAttachments.length > 0 && (
              <div className="dm-draft-attachments">
                  {draftAttachments.map((att, i) => <DraftAttachmentCard
                      key={att.localId}
                      attachment={att}
                      onRemove={() => onRemoveAttachment(i)}
                      onRetry={onRetryAttachment ? () => onRetryAttachment(att.localId) : undefined}
                  />)}
              </div>
          )}
          {!canSendMessages && (messageInput || draftAttachments.length > 0) && (
              // The box still holds the draft, so its placeholder cannot say this.
              <p className="message-blocked-note" role="status">{blockedText}</p>
          )}
          <div className="message-input-wrapper" ref={messageInputWrapperRef}>
              <button type="button" className="dm-attach-btn" title={t('Attach files')} aria-label={t('Attach files')} disabled={!canSendMessages} onClick={() => attachmentInputRef.current?.click()}>
                  <Paperclip size={18} aria-hidden="true" />
              </button>
              <input
                  ref={attachmentInputRef}
                  type="file"
                  multiple
                  accept="*/*"
                  style={{ display: 'none' }}
                  disabled={!canSendMessages}
                  onChange={(e) => {
                      onPickAttachments(e.target.files)
                      e.currentTarget.value = ''
                  }}
              />
              <button
                  type="button"
                  className="chat-emoji-btn"
                  disabled={!canSendMessages}
                  title={t('Emoji and GIFs')}
                  aria-label={t('Emoji and GIFs')}
                  aria-expanded={emojiOpen}
                  aria-controls={emojiOpen ? 'message-expression-picker' : undefined}
                  aria-haspopup="dialog"
                  onClick={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      toggleMessagePicker(e.currentTarget)
                  }}
              >
                  <Smile size={18} aria-hidden="true" />
              </button>
              {emojiOpen && emojiPickerPosition && createPortal(
                  <div
                      ref={emojiPickerRef}
                      id="message-expression-picker"
                      role="dialog"
                      aria-label={t('Emoji and GIFs')}
                      className="chat-emoji-picker-shell chat-emoji-picker-portal"
                      style={{
                          top: emojiPickerPosition.top,
                          left: emojiPickerPosition.left,
                          width: emojiPickerPosition.width,
                          height: emojiPickerPosition.height,
                      }}
                      onClick={(e) => e.stopPropagation()}
                  >
                      <CloseOnBack onClose={() => setEmojiOpen(false)} />
                      <EmojiPicker initialMode={messagePickerMode} onSelect={insertEmoji} autoFocus onClose={() => {
                          setEmojiOpen(false)
                          emojiPickerAnchorRef.current?.focus({ preventScroll: true })
                      }} onModeChange={mode => {
                          setMessagePickerMode(mode)
                          setLastExpressionMode(mode)
                      }} />
                  </div>,
                  document.body
              )}
              <AutoGrowTextarea
                  ref={textareaRef}
                  className="message-input"
                  aria-label={composerLabel}
                  aria-autocomplete="list"
                  aria-controls={mentionListOpen ? 'mention-suggestions' : emojiSuggest.controls}
                  aria-activedescendant={mentionListOpen ? `mention-option-${mentionActiveIndex}` : emojiSuggest.activeDescendant}
                  value={messageInput}
                  maxLength={MESSAGE_MAX_CHARACTERS * 2}
                  disabled={!canSendMessages}
                  onChange={(e) => {
                      handleInputChange(e.target.value, e.target.selectionStart)
                      emojiSuggest.track(e.target.value, e.target.selectionStart)
                  }}
                  onKeyDown={(e) => { if (!emojiSuggest.handleKeyDown(e)) handleKeyDown(e) }}
                  data-message-composer=""
                  onClick={(e) => {
                      syncMentionMenu(messageInput, e.currentTarget.selectionStart)
                      emojiSuggest.track(messageInput, e.currentTarget.selectionStart)
                  }}
                  onKeyUp={(e) => {
                      // These keys move in or close an open list.
                      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Escape') return
                      syncMentionMenu(messageInput, e.currentTarget.selectionStart)
                      emojiSuggest.track(messageInput, e.currentTarget.selectionStart)
                  }}
                  onBlur={() => {
                      window.setTimeout(() => {
                          closeMentionMenu()
                          emojiSuggest.close()
                      }, 120)
                  }}
                  onPaste={handlePaste}
                  placeholder={canSendMessages
                      ? (useCompactMobileTimestamp ? t('Message') : composerLabel)
                      : (!composerBlockedMessage && useCompactMobileTimestamp ? t('Read only') : blockedText)}
              />
              {/* The counter appears for the last 200 characters only; at 0 it turns red. */}
              {canSendMessages && remainingCharacters <= MESSAGE_COUNTER_THRESHOLD && (
                  <span className={`message-character-count${remainingCharacters < 0 ? ' is-over-limit' : remainingCharacters === 0 ? ' is-at-limit' : ''}`} aria-label={t('Characters remaining')}>
                      {remainingCharacters < 0 ? t('{{value}} over limit', { value: -remainingCharacters }) : remainingCharacters}
                  </span>
              )}
              {canSendMessages && inputWasShortened && (
                  <span className="message-truncation-note" role="status">
                      {t('Shortened to {{count}} characters', { count: MESSAGE_MAX_CHARACTERS })}
                  </span>
              )}
              <div className="message-input-actions" aria-label={t('Message actions')}>
                  <button
                      type="button"
                      className={`message-send-btn ${(hasVisibleText(messageInput) || draftAttachments.length > 0) ? 'is-ready' : ''}`}
                      disabled={!canSendMessages || hasPendingDraftAttachments(draftAttachments) || (!hasVisibleText(messageInput) && draftAttachments.length === 0)}
                      title={t('Send message')}
                      aria-label={t('Send message')}
                      onClick={() => {
                          if (!canSendMessages) return
                          submitMessage()
                      }}
                  >
                      <Send size={18} />
                  </button>
              </div>
          </div>
      </div>
    </>
  )
}
