import { t } from '../i18n'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronUp, LogIn, MicOff, Plus } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { resolveAvatarUrl, serverApi } from '../api'
import { handleMenuKeyboardNavigation } from '../menuKeyboardNavigation'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { occupiedVoiceRooms, quietVoiceRoom, readLastVoiceChannelId, type VoiceRoom } from '../voiceRooms'
import ServerPicture from './ServerPicture'
import { joinVoiceChannelInPlace } from './voiceChannelNavigation'

const MAX_CARDS = 3
const CARD_MIN_WIDTH = 270
const CARD_GAP = 10
const MORE_BUTTON_WIDTH = 66
const FACES_PER_CARD = 2
/** People can join while a server's member list is loading, so a missing name is looked up again. */
const MEMBERS_RETRY_MS = 30_000

interface Person { username: string; avatarUrl: string | null }

function cardsThatFit(width: number, rooms: number): number {
  for (let count = Math.min(MAX_CARDS, rooms); count > 1; count--) {
    const more = rooms > count ? MORE_BUTTON_WIDTH + CARD_GAP : 0
    if (count * CARD_MIN_WIDTH + (count - 1) * CARD_GAP + more <= width) return count
  }
  return 1
}

function peopleLabel(count: number): string {
  return count === 1 ? t('{{count}} person', { count }) : t('{{count}} people', { count })
}

function Faces({ room, people }: { room: VoiceRoom; people: Map<string, Person> }) {
  const known = room.userIds.flatMap((id) => {
    const person = people.get(id)
    return person ? [{ id, ...person }] : []
  }).slice(0, FACES_PER_CARD)
  const more = room.userIds.length - known.length
  const names = known.map((person) => person.username).join(', ')
  return (
    <span className="voice-room-faces" title={more > 0 && names ? `${names} +${more}` : names || undefined}>
      {known.map((person) => {
        const url = resolveAvatarUrl(person.avatarUrl)
        return (
          <span className="voice-room-face" key={person.id} aria-hidden="true">
            {url ? <img src={url} alt="" decoding="async" /> : person.username.charAt(0).toUpperCase()}
          </span>
        )
      })}
      {more > 0 && <span className="voice-room-face voice-room-face--more" aria-hidden="true">{known.length > 0 && '+'}{more}</span>}
      <span className="sr-only">{peopleLabel(room.userIds.length)}</span>
    </span>
  )
}

function RoomCard({ room, subtitle, people, busy }: { room: VoiceRoom; subtitle: string; people?: Map<string, Person>; busy: boolean }) {
  const { server, channel } = room
  const place = `${server.name} / ${channel.name}`
  return (
    <div className="voice-room-card" role="group" aria-label={place}>
      <ServerPicture server={server} className="voice-room-picture" />
      <span className="voice-room-copy" title={place}>
        <strong>{channel.name}</strong>
        <span>{subtitle}</span>
      </span>
      {people && <Faces room={room} people={people} />}
      <span className={`voice-room-join${people ? '' : ' voice-room-join--quiet'}`}>
        <button type="button" disabled={busy} onClick={() => void joinVoiceChannelInPlace(channel.id)}
          aria-label={t('Join {{name}}', { name: channel.name })}>{t('Join')}</button>
        <button type="button" disabled={busy} onClick={() => void joinVoiceChannelInPlace(channel.id, { muted: true })}
          aria-label={t('Join {{name}} with your microphone off', { name: channel.name })} title={t('Join with your microphone off')}>
          <MicOff size={15} aria-hidden="true" />
        </button>
      </span>
    </div>
  )
}

function MoreRooms({ rooms, busy }: { rooms: VoiceRoom[]; busy: boolean }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuId = useId()

  useEffect(() => {
    if (!open) return
    rootRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  const label = t('{{count}} more in voice', { count: rooms.length })
  return (
    <div className="voice-rooms-more" ref={rootRef}>
      <button type="button" ref={buttonRef} className="voice-rooms-more-btn" onClick={() => setOpen((current) => !current)}
        aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}>
        +{rooms.length}<ChevronUp size={14} aria-hidden="true" />
      </button>
      {open && (
        <div className="voice-rooms-menu" id={menuId} role="menu" aria-label={label}
          onKeyDown={(event) => {
            if (event.key === 'Escape' || event.key === 'Tab') {
              event.preventDefault()
              event.stopPropagation()
              setOpen(false)
              buttonRef.current?.focus()
              return
            }
            handleMenuKeyboardNavigation(event)
          }}>
          <span className="voice-rooms-menu-title" aria-hidden="true">{label}</span>
          {rooms.map(({ server, channel, userIds }) => (
            <button type="button" role="menuitem" key={channel.id} disabled={busy} className="voice-rooms-menu-item"
              title={t('Join {{name}}', { name: channel.name })}
              onClick={() => { setOpen(false); void joinVoiceChannelInPlace(channel.id) }}>
              <ServerPicture server={server} className="voice-room-picture" />
              <span className="voice-rooms-menu-name"><strong>{channel.name}</strong> <span>{server.name}</span></span>
              <span className="voice-rooms-menu-count">{peopleLabel(userIds.length)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

interface VoiceJoinCardsProps {
  /** The server on screen; null on the Friends and direct message pages. */
  viewedServerId: string | null
  /** The friends in voice are already listed beside this page. */
  friendsShownElsewhere: boolean
  isCompact: boolean
}

/** Shown in place of the call box while the user is not in voice: where people are talking now. */
export default function VoiceJoinCards({ viewedServerId, friendsShownElsewhere, isCompact }: VoiceJoinCardsProps) {
  const userId = useAuthStore((state) => state.user?.id ?? null)
  const token = useAuthStore((state) => state.token)
  const source = useAppStore(useShallow((state) => ({
    servers: state.servers, channelsByServerId: state.channelsByServerId, friends: state.friends,
    voiceStates: state.voiceStates, mutedServerIds: state.mutedServerIds,
  })))
  const membersByServerId = useAppStore((state) => state.membersByServerId)
  const serversLoading = useAppStore((state) => state.serversLoading)
  const joining = useAppStore((state) => state.joiningVoiceChannelId !== null)
  const { setShowCreateServer, setShowJoinServer } = useAppStore.getState()
  const rootRef = useRef<HTMLDivElement>(null)
  const membersLoadedAtRef = useRef(new Map<string, number>())
  const [width, setWidth] = useState(0)

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    setWidth(root.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => setWidth(root.clientWidth))
    observer.observe(root)
    return () => observer.disconnect()
  }, [])

  const rooms = useMemo(
    () => occupiedVoiceRooms(source, { selfId: userId, activeServerId: viewedServerId, friendsShownElsewhere }),
    [friendsShownElsewhere, source, userId, viewedServerId],
  )
  const shown = isCompact ? 1 : cardsThatFit(width, rooms.length)
  const cards = rooms.slice(0, shown)
  const people = useMemo(() => {
    const known = new Map<string, Person>()
    for (const members of Object.values(membersByServerId)) {
      for (const member of members) known.set(member.user_id, { username: member.username, avatarUrl: member.avatar_url ?? null })
    }
    for (const friend of source.friends) known.set(friend.id, { username: friend.username, avatarUrl: friend.avatar_url ?? null })
    return known
  }, [membersByServerId, source.friends])

  // Names and pictures are known only for friends and for servers opened before: the servers of
  // the cards on screen are loaded, the ones behind "+N" are not.
  const serversToLoad = cards
    .filter((room) => room.userIds.some((id) => !people.has(id)))
    .map((room) => room.server.id).join(',')
  useEffect(() => {
    for (const serverId of serversToLoad.split(',').filter(Boolean)) {
      const loadedAt = membersLoadedAtRef.current.get(serverId)
      if (loadedAt !== undefined && Date.now() - loadedAt < MEMBERS_RETRY_MS) continue
      membersLoadedAtRef.current.set(serverId, Date.now())
      serverApi.get(serverId, token)
        .then((detail) => useAppStore.getState().setMembersForServer(serverId, detail.members))
        .catch(() => {
          // The card still shows how many people are there.
        })
    }
  }, [serversToLoad, source.voiceStates, token])

  const quietRoom = rooms.length === 0
    ? quietVoiceRoom(source, { activeServerId: viewedServerId, lastChannelId: userId ? readLastVoiceChannelId(userId) : null })
    : null

  return (
    <div className="voice-rooms" ref={rootRef} role="group" aria-label={t('Join voice')}>
      {cards.map((room) => (
        <RoomCard key={room.channel.id} room={room} subtitle={room.server.name} people={people} busy={joining} />
      ))}
      {rooms.length > shown && <MoreRooms rooms={rooms.slice(shown)} busy={joining} />}
      {quietRoom && (
        <RoomCard room={quietRoom} busy={joining}
          subtitle={quietRoom.lastUsed ? t('Last used · no one here yet') : t('No one here yet')} />
      )}
      {source.servers.length === 0 && !serversLoading && (
        <>
          <span className="voice-rooms-hint">{t('Talk with your friends:')}</span>
          <button type="button" className="voice-rooms-start" onClick={() => setShowCreateServer(true)}>
            <Plus size={15} aria-hidden="true" />{t('Create a server')}
          </button>
          <button type="button" className="voice-rooms-start" onClick={() => setShowJoinServer(true)}>
            <LogIn size={15} aria-hidden="true" />{t('Join with an invite')}
          </button>
        </>
      )}
    </div>
  )
}
