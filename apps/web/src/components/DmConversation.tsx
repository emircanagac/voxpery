import { useGroupEvents } from '../hooks/useGroupEvents'
import type { HistoryView } from '../hooks/useHistoryWindow'
import { SkeletonConversation } from './Skeleton'
import { t } from '../i18n'
import type { Dispatch, FormEvent, SetStateAction } from 'react'
import type { NavigateFunction } from 'react-router'
import { ArrowRight, PanelRight, Settings, Users } from 'lucide-react'
import type { DmChannel, Friend, Message, Server, UserPublic } from '../api'
import ChatArea from './ChatArea'
import BlockedPersonNotice from './BlockedPersonNotice'
import type { MessageSearchOptions } from './MessageSearchPanel'
import { useCompactLayout, useNarrowLayout } from '../hooks/useCompactLayout'
import { DELETED_PEER_ID } from '../pages/homeSocialModel'
import { useAppStore } from '../stores/app'
import { useBlocksStore } from '../stores/blocks'
import { useDmPanelStore } from '../stores/dmPanel'
import OnboardingCard from './OnboardingCard'
import { replyTo, type ReplyTarget } from '../messageReplies'
import { setPersistedSocialView, type SocialView } from '../socialView'
import type { FriendsFilter } from '../friendsList'
import type { CachedDmMessage } from '../dmMessageCache'
import type { AttachmentDrafts } from '../hooks/useAttachmentDrafts'

/** Everything DmConversation reads or changes; the state itself stays in its parent. */
export type DmConversationProps = {
  activeDmChannelId: string | null
  storeDmChannels: DmChannel[]
  showSocialBootstrapLoading: boolean
  friends: Friend[]
  setView: Dispatch<SetStateAction<SocialView>>
  setFriendsFilter: Dispatch<SetStateAction<FriendsFilter>>
  voxperyServer: Server | null
  openOfficialCommunity: () => Promise<void>
  user: UserPublic | null
  displayedDmMessages: CachedDmMessage[]
  dmHasMoreOlder: boolean
  dmLoadingOlder: boolean
  dmHistory: HistoryView
  loadOlderDmMessages: () => Promise<void>
  showLatestDmMessages: () => Promise<void>
  dmConversationReady: boolean
  isNotificationHistoryPending: boolean
  dmUnreadDividerCount: number
  dmAttachmentDrafts: AttachmentDrafts
  dmInput: string
  handleDmInputChange: (value: string) => void
  handleSendDm: (_e?: FormEvent<Element> | undefined, forceContent?: string | undefined) => Promise<void>
  handleRetryDmMessage: (clientId: string) => Promise<void>
  onDeleteDmMessage: (message: CachedDmMessage) => void
  editingDmMessageId: string | null
  editingDmContent: string
  setEditingDmMessageId: Dispatch<SetStateAction<string | null>>
  setEditingDmContent: Dispatch<SetStateAction<string>>
  saveDmEdit: () => Promise<void>
  replyingToDm: ReplyTarget | null
  setReplyingToDm: Dispatch<SetStateAction<ReplyTarget | null>>
  isMessagesView: boolean
  dmSearch: string
  setDmSearch: Dispatch<SetStateAction<string>>
  dmPins: Message[]
  handlePinDmMessage: (messageId: string) => Promise<void>
  handleUnpinDmMessage: (messageId: string) => Promise<void>
  handleToggleDmReaction: (messageId: string, emoji: string, reacted: boolean) => Promise<void>
  handleRemoveDmLinkPreviews: (messageId: string) => Promise<void>
  setGroupDmDialog: Dispatch<SetStateAction<{ kind: "settings" | "add"; channelId: string; } | null>>
  notificationJumpMessageId: string | null
  dmSearchJump: { channelId: string; messageId: string; } | null
  handleDmNotificationAnchorVisible: () => void
  setDmSearchJump: Dispatch<SetStateAction<{ channelId: string; messageId: string; } | null>>
  dmSearchResults: Message[] | null
  dmSearchError: string | null
  dmSearchOptions: MessageSearchOptions
  retryDmSearch: () => void
  goToDmSearchResult: (messageId: string) => Promise<void>
  dmSearchJumpLoadingId: string | null
  navigate: NavigateFunction
}

/** The open direct or group conversation in the Home view, or its empty and loading states. */
export default function DmConversation(props: DmConversationProps) {
  const {
    activeDmChannelId,
    storeDmChannels,
    showSocialBootstrapLoading,
    friends,
    setView,
    setFriendsFilter,
    voxperyServer,
    openOfficialCommunity,
    user,
    displayedDmMessages,
    dmHasMoreOlder,
    dmLoadingOlder,
    dmHistory,
    loadOlderDmMessages,
    showLatestDmMessages,
    dmConversationReady,
    isNotificationHistoryPending,
    dmUnreadDividerCount,
    dmAttachmentDrafts,
    dmInput,
    handleDmInputChange,
    handleSendDm,
    handleRetryDmMessage,
    onDeleteDmMessage,
    editingDmMessageId,
    editingDmContent,
    setEditingDmMessageId,
    setEditingDmContent,
    saveDmEdit,
    replyingToDm,
    setReplyingToDm,
    isMessagesView,
    dmSearch,
    setDmSearch,
    dmPins,
    handlePinDmMessage,
    handleUnpinDmMessage,
    handleToggleDmReaction,
    handleRemoveDmLinkPreviews,
    setGroupDmDialog,
    notificationJumpMessageId,
    dmSearchJump,
    handleDmNotificationAnchorVisible,
    setDmSearchJump,
    dmSearchResults,
    dmSearchError,
    dmSearchOptions,
    retryDmSearch,
    goToDmSearchResult,
    dmSearchJumpLoadingId,
    navigate,
  } = props
  const compactLayout = useCompactLayout()
  const narrowLayout = useNarrowLayout()
  const dmPanelOpen = useDmPanelStore((state) => state.open)
  const toggleDmPanel = useDmPanelStore((state) => state.toggle)
  const panelLabel = dmPanelOpen ? t('Hide side panel') : t('Show side panel')
  const setMobileSidebarPanel = useAppStore((state) => state.setMobileSidebarPanel)
  const blockedIds = useBlocksStore((state) => state.ids)
  const dmChannel = activeDmChannelId ? storeDmChannels.find((c) => c.id === activeDmChannelId) : null
  const groupEvents = useGroupEvents(dmChannel)
  if (showSocialBootstrapLoading) {
    return (
      <SkeletonConversation />
    )
  }
  if (!dmChannel) {
    return (
      <div className="home-dm-chat">
        <div className="welcome-screen" style={{ padding: 24 }}>
          <OnboardingCard
            title={t('Start a conversation')}
            description={
              friends.length > 0
                ? t('Pick a friend from the sidebar or jump back to Friends to start your first DM.')
                : t('You need at least one friend before you can start a DM.')
            }
            actions={[
              {
                label: friends.length > 0 ? t('Open friends') : t('Add a friend'),
                onClick: () => {
                  setView('friends')
                  setPersistedSocialView('friends')
                  setFriendsFilter(friends.length > 0 ? 'all' : 'add')
                },
                icon: <Users size={14} />,
              },
              {
                label: voxperyServer ? t('Open community') : t('Join community'),
                onClick: () => {
                  void openOfficialCommunity()
                },
                variant: 'secondary',
                icon: <ArrowRight size={14} />,
              },
            ]}
          />
        </div>
      </div>
    )
  }
  const isGroupDm = !!dmChannel.is_group
  const blockedPeer = !isGroupDm && blockedIds.has(dmChannel.peer_id)
  const groupMembers = dmChannel.members ?? []
  const syntheticChannel = {
    id: dmChannel.id,
    server_id: '',
    name: dmChannel.peer_username,
    channel_type: 'text' as const,
    position: 0,
    description: isGroupDm ? t('{{count}} members', { count: groupMembers.length }) : null,
  }
  const dmMentionUsers = isGroupDm
    ? groupMembers.map((member) => ({ user_id: member.id, username: member.username, avatar_url: member.avatar_url, status: member.status }))
    : [
        { user_id: dmChannel.peer_id, username: dmChannel.peer_username, avatar_url: dmChannel.peer_avatar_url, status: dmChannel.peer_status },
        ...(user ? [{ user_id: user.id, username: user.username, avatar_url: user.avatar_url ?? null, status: user.status }] : []),
      ]
  return (
    <ChatArea
      activeChannel={syntheticChannel}
      onOpenChannelList={compactLayout ? () => setMobileSidebarPanel('social') : undefined}
      channelListLabel={t("Open direct messages")}
      messages={displayedDmMessages}
      groupEvents={groupEvents}
      hasMoreOlder={dmHasMoreOlder}
      loadingOlder={dmLoadingOlder}
      onLoadOlder={loadOlderDmMessages}
      loadingNewer={dmHistory.loadingNewer}
      onLoadNewer={dmHistory.loadNewer}
      onReturnToLatest={dmHistory.historical ? () => { void showLatestDmMessages() } : undefined}
      newSinceHistoricalCount={dmHistory.newCount}
      returningToLatest={dmHistory.returning}
      loading={(!dmConversationReady || isNotificationHistoryPending)
        && (displayedDmMessages.length === 0 || isNotificationHistoryPending)}
      unreadDividerCount={dmUnreadDividerCount}
      draftAttachments={dmAttachmentDrafts.attachments}
      messageInput={dmInput}
      onPickAttachments={dmAttachmentDrafts.add}
      onRemoveAttachment={dmAttachmentDrafts.remove}
      onRetryAttachment={dmAttachmentDrafts.retry}
      onMessageInputChange={handleDmInputChange}
      onSendMessage={handleSendDm}
      onRetryMessage={handleRetryDmMessage}
      onDeleteMessage={onDeleteDmMessage}
      editingMessageId={editingDmMessageId}
      editingContent={editingDmContent}
      onEditMessage={(msg) => {
        setEditingDmMessageId(msg.id)
        setEditingDmContent(msg.contentToEdit ?? msg.content)
      }}
      onEditingContentChange={setEditingDmContent}
      onSaveEdit={saveDmEdit}
      onCancelEdit={() => {
        setEditingDmMessageId(null)
        setEditingDmContent('')
      }}
      currentUserId={user?.id ?? null}
      isDm
      isGroupDm={isGroupDm}
      mentionUsers={dmMentionUsers}
      replyingTo={replyingToDm}
      onCancelReply={() => setReplyingToDm(null)}
      onReplyToMessage={blockedPeer ? undefined : (msg) => setReplyingToDm(replyTo(msg))}
      canSendMessages={!blockedPeer}
      composerNotice={blockedPeer ? <BlockedPersonNotice userId={dmChannel.peer_id} username={dmChannel.peer_username} /> : undefined}
      isViewActive={isMessagesView}
      searchQuery={dmSearch}
      onSearchChange={setDmSearch}
      pinnedMessages={dmPins}
      onGoToPinnedMessage={(messageId) => { void goToDmSearchResult(messageId) }}
      pinnedJumpLoadingId={dmSearchJumpLoadingId}
      onPinMessage={blockedPeer ? undefined : handlePinDmMessage}
      onUnpinMessage={handleUnpinDmMessage}
      onToggleReaction={blockedPeer ? undefined : handleToggleDmReaction}
      onRemoveLinkPreviews={handleRemoveDmLinkPreviews}
      emptyStateTitle={isGroupDm ? t('Welcome to {{name}}', { name: dmChannel.peer_username }) : t('Start your conversation with {{name}}', { name: dmChannel.peer_username })}
      emptyStateDescription={isGroupDm ? t('This is the beginning of this group conversation.') : t('This is the beginning of your direct message history.')}
      headerActions={<>
        {isGroupDm && (
          <button
            type="button"
            className="chat-header-member-btn"
            onClick={() => setGroupDmDialog({ kind: 'settings', channelId: dmChannel.id })}
            title={t('Group settings')}
            aria-label={t('Group settings')}
          >
            <Settings size={17} />
          </button>
        )}
        {/* Without room for a right column there is no panel, and a deleted account has none. */}
        {!narrowLayout && (isGroupDm || dmChannel.peer_id !== DELETED_PEER_ID) && (
          <button
            type="button"
            className="chat-header-member-btn"
            onClick={toggleDmPanel}
            title={panelLabel}
            aria-label={panelLabel}
            aria-pressed={dmPanelOpen}
          >
            <PanelRight size={17} aria-hidden="true" />
          </button>
        )}
      </>}
      jumpToMessageId={notificationJumpMessageId
        ?? (dmSearchJump?.channelId === activeDmChannelId ? dmSearchJump.messageId : null)}
      onJumpToMessageHandled={notificationJumpMessageId ? handleDmNotificationAnchorVisible : () => setDmSearchJump(null)}
      searchResults={dmSearchResults}
      searchError={dmSearchError}
      searchOptions={dmSearchOptions}
      onRetrySearch={retryDmSearch}
      searchScopeLabel={t('this conversation')}
      onGoToSearchResult={(messageId) => { void goToDmSearchResult(messageId) }}
      searchJumpingMessageId={dmSearchJumpLoadingId}
      onOpenAppLink={(path) => navigate(path)}
    />
  )
}
