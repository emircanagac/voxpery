import type { HistoryView } from '../hooks/useHistoryWindow'
import type { NavigateFunction } from 'react-router'
import type { Message, Server, User } from '../api'
import type { ReplyTarget } from '../messageReplies'
import type { SocialView } from '../socialView'
import type { FriendsFilter } from '../friendsList'
import type { AttachmentDrafts } from '../hooks/useAttachmentDrafts'
import type { DmChannel, Friend, FriendRequest } from '../api/contracts'
import type { CachedDmMessage } from '../dmMessageCache'
import type { Dispatch, FormEvent, RefObject, SetStateAction } from 'react'
import FriendsPage from '../components/friends/FriendsPage'
import DmConversation from '../components/DmConversation'
import type { MessageSearchOptions } from '../components/MessageSearchPanel'

interface HomeSocialContentProps {
  acceptRequest: (requestId: string) => Promise<void>
  activeDmChannelId: string | null
  addFriendInputRef: RefObject<HTMLInputElement | null>
  addFriendMessage: { text: string; tone: "success" | "info" | "error"; } | null
  addFriendUsername: string
  cancelOutgoingRequest: (requestId: string) => Promise<void>
  displayedDmMessages: CachedDmMessage[]
  dmConversationReady: boolean
  dmAttachmentDrafts: AttachmentDrafts
  dmHasMoreOlder: boolean
  dmInput: string
  dmLoadingOlder: boolean
  dmPins: Message[]
  dmSearch: string
  dmSearchJump: { channelId: string; messageId: string; } | null
  dmSearchJumpLoadingId: string | null
  dmSearchResults: Message[] | null
  dmSearchError: string | null
  dmSearchOptions: MessageSearchOptions
  retryDmSearch: () => void
  dmUnreadDividerCount: number
  editingDmContent: string
  editingDmMessageId: string | null
  friends: Friend[]
  friendsFilter: FriendsFilter
  friendsSearch: string
  friendsSearchRef: RefObject<HTMLInputElement | null>
  goToDmSearchResult: (messageId: string) => Promise<void>
  handleDmInputChange: (value: string) => void
  handleDmNotificationAnchorVisible: () => void
  handlePinDmMessage: (messageId: string) => Promise<void>
  handleRetryDmMessage: (clientId: string) => Promise<void>
  handleSendDm: (_e?: FormEvent, forceContent?: string) => Promise<void>
  handleToggleDmReaction: (messageId: string, emoji: string, reacted: boolean) => Promise<void>
  handleRemoveDmLinkPreviews: (messageId: string) => Promise<void>
  handleUnpinDmMessage: (messageId: string) => Promise<void>
  incomingRequests: FriendRequest[]
  isMessagesView: boolean
  isNotificationHistoryPending: boolean
  dmHistory: HistoryView
  loadOlderDmMessages: () => Promise<void>
  showLatestDmMessages: () => Promise<void>
  navigate: NavigateFunction
  notificationJumpMessageId: string | null
  openAddFriend: () => void
  openMessageForFriend: (peerId: string) => Promise<void>
  openOfficialCommunity: () => Promise<void>
  openingDmPeerId: string | null
  pendingRequestIds: ReadonlySet<string>
  rejectRequest: (requestId: string) => Promise<void>
  replyingToDm: ReplyTarget | null
  saveDmEdit: () => Promise<void>
  sendFriendRequest: () => Promise<void>
  sendingFriendRequest: boolean
  setAddFriendUsername: Dispatch<SetStateAction<string>>
  onDeleteDmMessage: (message: CachedDmMessage) => void
  setDmSearch: Dispatch<SetStateAction<string>>
  setDmSearchJump: Dispatch<SetStateAction<{ channelId: string; messageId: string; } | null>>
  setEditingDmContent: Dispatch<SetStateAction<string>>
  setEditingDmMessageId: Dispatch<SetStateAction<string | null>>
  setFriendsFilter: Dispatch<SetStateAction<FriendsFilter>>
  setFriendsSearch: Dispatch<SetStateAction<string>>
  setGroupDmDialog: Dispatch<SetStateAction<{ kind: "settings" | "add"; channelId: string; } | null>>
  setReplyingToDm: Dispatch<SetStateAction<ReplyTarget | null>>
  setView: Dispatch<SetStateAction<SocialView>>
  showSocialBootstrapLoading: boolean
  socialContentRef: RefObject<HTMLDivElement | null>
  storeDmChannels: DmChannel[]
  user: User | null
  view: SocialView
  visibleFriends: Friend[]
  visibleIncomingRequests: FriendRequest[]
  visibleOutgoingRequests: FriendRequest[]
  voxperyServer: Server | null
}

export default function HomeSocialContent({
  acceptRequest,
  activeDmChannelId,
  addFriendInputRef,
  addFriendMessage,
  addFriendUsername,
  cancelOutgoingRequest,
  displayedDmMessages,
  dmConversationReady,
  dmAttachmentDrafts,
  dmHasMoreOlder,
  dmInput,
  dmLoadingOlder,
  dmPins,
  dmSearch,
  dmSearchJump,
  dmSearchJumpLoadingId,
  dmSearchResults,
  dmSearchError,
  dmSearchOptions,
  retryDmSearch,
  dmUnreadDividerCount,
  editingDmContent,
  editingDmMessageId,
  friends,
  friendsFilter,
  friendsSearch,
  friendsSearchRef,
  goToDmSearchResult,
  handleDmInputChange,
  handleDmNotificationAnchorVisible,
  handlePinDmMessage,
  handleRetryDmMessage,
  handleSendDm,
  handleToggleDmReaction,
  handleRemoveDmLinkPreviews,
  handleUnpinDmMessage,
  incomingRequests,
  isMessagesView,
  isNotificationHistoryPending,
  dmHistory,
  loadOlderDmMessages,
  showLatestDmMessages,
  navigate,
  notificationJumpMessageId,
  openAddFriend,
  openMessageForFriend,
  openOfficialCommunity,
  openingDmPeerId,
  pendingRequestIds,
  rejectRequest,
  replyingToDm,
  saveDmEdit,
  sendFriendRequest,
  sendingFriendRequest,
  setAddFriendUsername,
  onDeleteDmMessage,
  setDmSearch,
  setDmSearchJump,
  setEditingDmContent,
  setEditingDmMessageId,
  setFriendsFilter,
  setFriendsSearch,
  setGroupDmDialog,
  setReplyingToDm,
  setView,
  showSocialBootstrapLoading,
  socialContentRef,
  storeDmChannels,
  user,
  view,
  visibleFriends,
  visibleIncomingRequests,
  visibleOutgoingRequests,
  voxperyServer,
}: HomeSocialContentProps) {
  return (
    <>
      <div ref={socialContentRef} className={`social-content${view === 'dm' ? ' social-content-dm' : ' social-content--friends'}`}>
        {view === 'friends' && user && (
          <FriendsPage
            user={user}
            friends={friends}
            shownFriends={visibleFriends}
            loading={showSocialBootstrapLoading}
            incomingCount={incomingRequests.length}
            requests={{
              incoming: visibleIncomingRequests, outgoing: visibleOutgoingRequests, pendingIds: pendingRequestIds,
              onAccept: acceptRequest, onDecline: rejectRequest, onCancel: cancelOutgoingRequest,
            }}
            filter={friendsFilter}
            onFilter={setFriendsFilter}
            search={friendsSearch}
            onSearch={setFriendsSearch}
            searchRef={friendsSearchRef}
            addForm={{
              inputRef: addFriendInputRef, username: addFriendUsername, setUsername: setAddFriendUsername,
              message: addFriendMessage, sending: sendingFriendRequest, submit: sendFriendRequest, open: openAddFriend,
            }}
            openingPeerId={openingDmPeerId}
            onMessage={openMessageForFriend}
            inCommunity={voxperyServer !== null}
            onOpenCommunity={() => void openOfficialCommunity()}
          />
        )}

        {view === 'dm' && (
          <DmConversation
            {...{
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
            }}
          />
        )}
      </div>
    </>
  )
}
