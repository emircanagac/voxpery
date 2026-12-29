import type { Dispatch, RefObject, SetStateAction } from 'react'
import { ChevronLeft, ChevronRight, Search, Send, UserPlus, Users, UserX, X } from 'lucide-react'
import type { Friend, User } from '../../api/contracts'
import SkeletonRows from '../Skeleton'
import { formatBadgeCount } from '../../formatUnreadBadgeCount'
import { isActiveFriend, type FriendsFilter } from '../../friendsList'
import { useCompactLayout } from '../../hooks/useCompactLayout'
import { t } from '../../i18n'
import { openUserSettings } from '../../openUserSettings'
import { useAppStore } from '../../stores/app'
import { useBlocksStore } from '../../stores/blocks'
import FriendList from './FriendList'
import FriendRequests, { type FriendRequestsProps } from './FriendRequests'
import FriendsWelcome from './FriendsWelcome'

export interface FriendsPageProps {
  user: User
  friends: Friend[]
  /** Those of `friends` that the tab and the search leave. */
  shownFriends: Friend[]
  loading: boolean
  /** Every request that waits, whatever the search shows. */
  incomingCount: number
  requests: Omit<FriendRequestsProps, 'searching'>
  filter: FriendsFilter
  onFilter: (filter: FriendsFilter) => void
  search: string
  onSearch: (search: string) => void
  searchRef: RefObject<HTMLInputElement | null>
  addForm: {
    inputRef: RefObject<HTMLInputElement | null>
    username: string
    setUsername: Dispatch<SetStateAction<string>>
    message: { text: string; tone: 'success' | 'info' | 'error' } | null
    sending: boolean
    submit: () => Promise<void>
    open: () => void
  }
  openingPeerId: string | null
  onMessage: (friendId: string) => Promise<void>
  inCommunity: boolean
  onOpenCommunity: () => void
}

/** The Friends page: friends by where they are, requests, and the form to add someone. */
export default function FriendsPage(props: FriendsPageProps) {
  const { user, friends, shownFriends, filter, search, addForm } = props
  const compactLayout = useCompactLayout()
  const setMobileSidebarPanel = useAppStore((state) => state.setMobileSidebarPanel)
  const waiting = props.incomingCount + useAppStore((state) => state.ownershipOffers.length)
  const blockedCount = useBlocksStore((state) => state.people.length)
  const searching = search.trim() !== ''
  const clearSearch = () => { props.onSearch(''); props.searchRef.current?.focus() }
  const searchLabel = filter === 'requests' ? t('Search requests') : t('Search friends')
  const tabs: { filter: FriendsFilter; label: string; count: number; name?: string }[] = [
    { filter: 'online', label: t('Online'), count: friends.filter(isActiveFriend).length },
    { filter: 'all', label: t('All'), count: friends.length },
    { filter: 'requests', label: t('Requests'), count: waiting, name: waiting > 0 ? t('Requests, {{count}} waiting for you', { count: waiting }) : undefined },
  ]

  return (
    <>
      <header className="friends-page-header">
        {compactLayout && (
          <button
            type="button"
            className="chat-header-member-btn chat-header-channels-btn"
            onClick={() => setMobileSidebarPanel('social')}
            title={t('Open direct messages')}
            aria-label={t('Open direct messages')}
          >
            <ChevronLeft size={20} />
          </button>
        )}
        <div className="friends-page-title"><Users size={22} aria-hidden="true" /><h1>{t('Friends')}</h1></div>
      </header>
      <div className="friends-toolbar">
        <div className="friends-tabs" role="group" aria-label={t('Friends filters')}>
          {tabs.map((tab) => (
            <button
              key={tab.filter}
              type="button"
              className={tab.filter === 'requests' && tab.count > 0 ? 'has-new' : undefined}
              aria-pressed={filter === tab.filter}
              aria-label={tab.name}
              onClick={() => {
                if (tab.filter === 'requests' || filter === 'requests') props.onSearch('')
                props.onFilter(tab.filter)
              }}
            >
              <span>{tab.label}</span>
              <span className="friends-count" aria-hidden="true">{formatBadgeCount(tab.count) || 0}</span>
            </button>
          ))}
        </div>
        {filter !== 'add' && (
          <div className="friends-search">
            <Search size={16} aria-hidden="true" />
            <input
              ref={props.searchRef}
              type="search"
              aria-label={searchLabel}
              placeholder={searchLabel}
              value={search}
              onChange={(event) => props.onSearch(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Escape' && search) { event.stopPropagation(); props.onSearch('') } }}
            />
            <button type="button" title={t('Clear search')} aria-label={t('Clear friends search')} disabled={!search} onClick={clearSearch}>
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        )}
        <button type="button" className="btn btn-primary friends-add" aria-pressed={filter === 'add'} onClick={addForm.open}>
          <UserPlus size={16} aria-hidden="true" />
          <span>{t('Add friend')}</span>
        </button>
      </div>
      <div className="home-friends-scroll">
        {filter === 'add'
          ? <AddFriend {...addForm} />
          : filter === 'requests'
            ? <FriendRequests {...props.requests} searching={searching} />
            : <FriendsView {...props} searching={searching} shownFriends={shownFriends} clearSearch={clearSearch} user={user} />}
        {blockedCount > 0 && filter !== 'add' && !searching && (
          <button type="button" className="friends-blocked-link" onClick={() => openUserSettings('privacy')}>
            <UserX size={15} aria-hidden="true" />
            <span>{blockedCount === 1 ? t('{{count}} blocked person', { count: blockedCount }) : t('{{count}} blocked people', { count: blockedCount })}</span>
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        )}
      </div>
    </>
  )
}

function FriendsView({ user, friends, shownFriends, loading, searching, clearSearch, onFilter, addForm, inCommunity, onOpenCommunity, openingPeerId, onMessage }: FriendsPageProps & {
  searching: boolean
  clearSearch: () => void
}) {
  if (loading) {
    return <SkeletonRows kind="friend" count={6} title />
  }
  if (shownFriends.length > 0) return <FriendList friends={shownFriends} openingPeerId={openingPeerId} onMessage={onMessage} />
  if (searching) {
    return (
      <div className="friends-empty-state">
        <Search size={28} aria-hidden="true" />
        <h2>{t('No matching friends')}</h2>
        <button type="button" className="btn btn-secondary" onClick={clearSearch}>{t('Clear search')}</button>
      </div>
    )
  }
  if (friends.length === 0) return <FriendsWelcome user={user} inCommunity={inCommunity} onAddFriend={addForm.open} onOpenCommunity={onOpenCommunity} />
  return (
    <div className="friends-empty-state">
      <Users size={28} aria-hidden="true" />
      <h2>{t('No one\'s online right now.')}</h2>
      <button type="button" className="btn btn-secondary" onClick={() => onFilter('all')}>{t('Show everyone')}</button>
    </div>
  )
}

function AddFriend({ inputRef, username, setUsername, message, sending, submit }: FriendsPageProps['addForm']) {
  return (
    <section className="friends-group" aria-labelledby="add-friend-title">
      <h2 className="friends-group__title" id="add-friend-title">{t('Add a friend')}</h2>
      <div className="friends-box friends-add-form">
        <p>{t('Enter their username. They get a request and appear in your list once they accept it.')}</p>
        <form aria-busy={sending} onSubmit={(event) => { event.preventDefault(); void submit() }}>
          <input
            ref={inputRef}
            aria-label={t('Friend username')}
            placeholder={t('Enter username')}
            value={username}
            disabled={sending}
            onChange={(event) => setUsername(event.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={!username.trim() || sending}>
            <Send size={15} aria-hidden="true" />
            <span>{sending ? t('Sending...') : t('Send Request')}</span>
          </button>
        </form>
        {message && <div className={`friends-add-message is-${message.tone}`} role={message.tone === 'error' ? 'alert' : 'status'}>{message.text}</div>}
      </div>
    </section>
  )
}
