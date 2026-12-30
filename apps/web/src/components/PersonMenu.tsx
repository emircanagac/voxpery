import { useState } from 'react'
import {
  ArrowRight, Ban, CircleSlash, Flag, Headphones, HeadphoneOff, MessageCircle, Mic, MicOff, NotebookPen, PhoneOff, Settings2, Shield,
  Timer, TimerOff, UserCheck, UserMinus, UserPlus, UserRound, UserX, Video, VideoOff, Volume2, VolumeX,
} from 'lucide-react'
import { serverApi } from '../api'
import { acceptRequestWithNotice, addFriendWithNotice, useWaitingRequest } from '../friendRequests'
import { t } from '../i18n'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { useIsBlocked } from '../stores/blocks'
import { usePeopleStore, type PersonTarget } from '../stores/people'
import { useSocketStore } from '../stores/socket'
import { useConnectionLost } from '../hooks/useConnectionLost'
import { useToastStore } from '../stores/toast'
import { openUserSettings } from '../openUserSettings'
import { outranksMember } from '../rolePermissions'
import { createSecureId } from '../secureId'
import { activeTimeoutUntil } from '../timeouts'
import { unblockWithNotice } from '../unblock'
import { presenceLabel } from '../pages/homeSocialModel'
import type { MenuAnchor } from '../useViewportMenu'
import { getRemotePlaybackVolume, readRemotePlaybackVolumes, remoteVoiceVolumeLimit, saveVoiceVolume, setVoiceMutedForMe } from '../webrtc/remotePlaybackVolume'
import AvatarImage from './AvatarImage'
import InviteToServerItem from './InviteToServerItem'
import { MuteItem } from './NotificationItems'
import Menu, { MenuGroup, MenuHeader, MenuItem, MenuSeparator, MenuTile, MenuTiles, Submenu } from './Menu'
import type { PersonDialog } from './PersonDialogs'

interface PersonMenuProps {
  target: PersonTarget & { anchor: MenuAnchor }
  onMessage: (userId: string) => void
  onDialog: (dialog: PersonDialog) => void
}

/**
 * The menu of a person, the same wherever their name shows. Everyday choices come first, then what
 * changes things for everyone in the voice channel, then moderation; nobody sees what they may not do.
 */
export default function PersonMenu({ target, onMessage, onDialog }: PersonMenuProps) {
  const { anchor, serverId, inDm, inVoice } = target
  const userId = target.member.user_id
  const token = useAuthStore((state) => state.token)
  const currentUserId = useAuthStore((state) => state.user?.id)
  const { closePersonMenu: close, openProfile } = usePeopleStore.getState()
  const permissions = usePeopleStore((state) => state.server?.serverId === serverId ? state.server : null)
  const ownVoice = usePeopleStore((state) => state.ownVoice)
  const server = useAppStore((state) => serverId ? state.servers.find((entry) => entry.id === serverId) : undefined)
  const members = useAppStore((state) => serverId === state.activeServerId ? state.members : (serverId && state.membersByServerId[serverId]) || undefined)
  const channels = useAppStore((state) => serverId === state.activeServerId ? state.channels : (serverId && state.channelsByServerId[serverId]) || undefined)
  const friend = useAppStore((state) => state.friends.find((entry) => entry.id === userId))
  const conversation = useAppStore((state) => state.dmChannels.find((channel) => !channel.is_group && channel.peer_id === userId))
  const voiceChannelId = useAppStore((state) => state.voiceStates[userId] ?? null)
  const voice = useAppStore((state) => state.voiceControls[userId])
  const sendWs = useSocketStore((state) => state.send)
  const statusUnknown = useConnectionLost() && userId !== currentUserId
  const blocked = useIsBlocked(userId)
  const waiting = useWaitingRequest(userId)

  const liveMember = members?.find((entry) => entry.user_id === userId)
  const member = { ...target.member, ...liveMember }
  const { username } = member
  const isSelf = userId === currentUserId
  const place = { serverId: liveMember || !members ? serverId : null, inDm }
  const profile = (focusNote = false) => openProfile(member, place, focusNote)

  const isViewerOwner = !!server && server.owner_id === currentUserId
  const isTargetOwner = !!server && server.owner_id === userId
  const outranks = outranksMember(members, server?.owner_id, currentUserId, userId)
  const may = (allowed: boolean | undefined) => isViewerOwner || !!allowed

  // Only a voice channel of this server is the server's to moderate.
  const voiceChannel = channels?.find((channel) => channel.id === voiceChannelId && channel.channel_type === 'voice')
  const canMute = !!voiceChannel && may(permissions?.mute)
  const canDeafen = !!voiceChannel && may(permissions?.deafen)
  const serverMuted = !!voice?.serverMuted
  const serverDeafened = !!voice?.serverDeafened
  const otherVoiceChannels = channels?.filter((channel) => channel.channel_type === 'voice' && channel.id !== voiceChannelId) ?? []
  const canMove = !isSelf && !!voiceChannel && may(permissions?.move) && otherVoiceChannels.length > 0
  const canDisconnect = !isSelf && !!voiceChannel && may(permissions?.disconnect)
  const setVoiceControl = (patch: { muted?: boolean; deafened?: boolean }) => sendWs('SetVoiceControl', {
    target_user_id: userId,
    muted: serverMuted,
    deafened: serverDeafened,
    screen_sharing: !!voice?.screenSharing,
    camera_on: !!voice?.cameraOn,
    ...patch,
  })
  const muteItem = canMute && (!isSelf || serverMuted) && (
    <MenuItem icon={serverMuted ? <Mic size={16} /> : <MicOff size={16} />} onSelect={() => setVoiceControl({ muted: !serverMuted })}>
      {serverMuted ? t('Remove server mute') : t('Mute microphone')}
    </MenuItem>
  )
  const deafenItem = canDeafen && (!isSelf || serverDeafened) && (
    <MenuItem icon={serverDeafened ? <Headphones size={16} /> : <HeadphoneOff size={16} />} onSelect={() => setVoiceControl({ deafened: !serverDeafened })}>
      {serverDeafened ? t('Remove server deafen') : t('Deafen')}
    </MenuItem>
  )

  const label = inVoice ? t('Voice actions for {{username}}', { username }) : t('Actions for {{username}}', { username })

  const notify = async (task: Promise<unknown>, done: [string, string], failed: [string, string]) => {
    const { pushToast } = useToastStore.getState()
    try {
      await task
      pushToast({ level: 'info', title: done[0], message: done[1] })
    } catch (error) {
      pushToast({ level: 'error', title: failed[0], message: error instanceof Error ? error.message : failed[1] })
    }
  }

  // A server mute or deafen stays on the membership after the member leaves voice; this lifts it.
  const storedMute = !voiceChannel && may(permissions?.mute) && !!liveMember?.voice_server_muted
  const storedDeafen = !voiceChannel && may(permissions?.deafen) && !!liveMember?.voice_server_deafened
  const clearStoredRestriction = () => notify(
    serverApi.clearMemberVoiceModeration(serverId!, userId, { muted: storedMute, deafened: storedDeafen }, token).then((next) => {
      const store = useAppStore.getState()
      if (store.activeServerId === serverId) store.setMembers(store.members.map((entry) => entry.user_id === userId ? { ...entry, ...next } : entry))
    }),
    [t('Voice restriction removed'), t('They can speak and hear in voice again.')],
    [t('Could not remove the voice restriction'), t('Try again.')],
  )
  const storedRestrictionItem = (storedMute || storedDeafen) && (
    <MenuItem icon={<Mic size={16} />} onSelect={() => { void clearStoredRestriction() }}>
      {storedMute && storedDeafen ? t('Remove server mute and deafen') : storedMute ? t('Remove server mute') : t('Remove server deafen')}
    </MenuItem>
  )

  const canEditRoles = !!liveMember && isViewerOwner
  const rolesItem = canEditRoles && (
    <MenuItem icon={<Shield size={16} />} onSelect={() => onDialog({ kind: 'roles', serverId: serverId!, userId, username })}>{t('Manage roles')}</MenuItem>
  )

  if (isSelf) {
    // Only the call on this device can be changed from here.
    const own = ownVoice && ownVoice.channelId === voiceChannelId ? ownVoice : null
    return (
      <Menu anchor={anchor} label={label} onClose={close}>
        {own && (
          <>
            <MenuItem icon={own.muted ? <Mic size={16} /> : <MicOff size={16} />} disabled={own.muteLocked} onSelect={own.toggleMute}>
              {own.muted ? t('Unmute microphone') : t('Mute microphone')}
            </MenuItem>
            <MenuItem icon={own.deafened ? <Headphones size={16} /> : <HeadphoneOff size={16} />} disabled={own.deafenLocked} onSelect={own.toggleDeafen}>
              {own.deafened ? t('Undeafen') : t('Deafen')}
            </MenuItem>
            <MenuItem icon={own.cameraOn ? <VideoOff size={16} /> : <Video size={16} />} onSelect={own.toggleCamera}>
              {own.cameraOn ? t('Turn off camera') : t('Turn on camera')}
            </MenuItem>
            <MenuItem icon={<Settings2 size={16} />} onSelect={() => openUserSettings('voice')}>{t('Voice settings')}</MenuItem>
            <MenuSeparator />
          </>
        )}
        <MenuItem icon={<UserRound size={16} />} onSelect={() => profile()}>{t('View profile')}</MenuItem>
        {rolesItem}
        {(serverMuted || serverDeafened) && (muteItem || deafenItem) && <MenuSeparator />}
        {muteItem}
        {deafenItem}
        {storedRestrictionItem}
        {own && (
          <>
            <MenuSeparator />
            <MenuItem danger icon={<PhoneOff size={16} />} onSelect={own.leave}>{t('Leave voice')}</MenuItem>
          </>
        )}
      </Menu>
    )
  }

  const canHear = inVoice || (!!voiceChannelId && voiceChannelId === ownVoice?.channelId)
  const timedOut = !!activeTimeoutUntil(liveMember?.timed_out_until)
  const canTimeout = outranks && may(permissions?.timeout)
  const canKick = outranks && may(permissions?.kick)
  const canBan = outranks && may(permissions?.ban)
  const report = liveMember && permissions?.report
  const reportItem = report && (
    <MenuItem icon={<Flag size={16} />} onSelect={() => report({ user_id: userId, username })}>{t('Report')}</MenuItem>
  )
  const moderationItems = (canTimeout || canKick || canBan) && (
    <>
      <MenuSeparator />
      {canTimeout && !timedOut && (
        <MenuItem danger icon={<Timer size={16} />} onSelect={() => onDialog({ kind: 'timeout', serverId: serverId!, userId, username })}>{t('Time out…')}</MenuItem>
      )}
      {canTimeout && timedOut && (
        <MenuItem
          icon={<TimerOff size={16} />}
          onSelect={() => {
            void notify(
              serverApi.clearMemberTimeout(serverId!, userId, token),
              [t('Timeout removed'), t('They can send messages again.')],
              [t('Could not remove timeout'), t('Could not remove the timeout.')],
            )
          }}
        >
          {t('Remove timeout')}
        </MenuItem>
      )}
      {canKick && (
        <MenuItem danger icon={<UserX size={16} />} onSelect={() => onDialog({ kind: 'kick', serverId: serverId!, userId, username })}>{t('Kick from server…')}</MenuItem>
      )}
      {canBan && (
        <MenuItem danger icon={<Ban size={16} />} onSelect={() => onDialog({ kind: 'ban', serverId: serverId!, userId, username })}>{t('Ban…')}</MenuItem>
      )}
    </>
  )
  const serverItems = <>{rolesItem}{storedRestrictionItem}{reportItem}{moderationItems}</>
  const moderatesVoice = !!(muteItem || deafenItem || canMove || canDisconnect)
  const role = isTargetOwner ? t('Owner') : liveMember && member.role.toLowerCase() !== 'member' ? member.role : null

  return (
    <Menu anchor={anchor} label={label} className="person-menu" onClose={close}>
      <MenuHeader
        name={username}
        detail={[role ?? (member.status && presenceLabel(member.status, statusUnknown)), voiceChannel && t('in {{channel}}', { channel: voiceChannel.name })].filter(Boolean).join(' · ')}
        picture={(
          <span className="menu-header-picture" aria-hidden="true">
            {member.avatar_url ? <AvatarImage url={member.avatar_url} /> : username.charAt(0).toUpperCase()}
          </span>
        )}
      />
      <MenuTiles label={t('Shortcuts')}>
        <MenuTile icon={<UserRound size={18} />} label={t('Profile')} onSelect={() => profile()} />
        {!inDm && !blocked && <MenuTile icon={<MessageCircle size={18} />} label={t('Message')} onSelect={() => onMessage(userId)} />}
        <MenuTile icon={<NotebookPen size={18} />} label={t('Note')} onSelect={() => profile(true)} />
      </MenuTiles>
      {canHear && <VoiceVolume userId={userId} username={username} />}
      {!friend && !blocked && (waiting?.direction === 'incoming' ? (
        <MenuItem icon={<UserCheck size={16} />} onSelect={() => { void acceptRequestWithNotice(waiting.request) }}>{t('Accept friend request')}</MenuItem>
      ) : waiting ? (
        <MenuItem icon={<UserCheck size={16} />} disabled onSelect={() => {}}>{t('Friend request sent')}</MenuItem>
      ) : (
        <MenuItem icon={<UserPlus size={16} />} onSelect={() => { void addFriendWithNotice(username) }}>{t('Add friend')}</MenuItem>
      ))}
      {friend && !serverId && <InviteToServerItem userId={userId} username={username} />}
      {friend && !serverId && conversation && <MuteItem kind="dm" id={conversation.id} />}
      {moderatesVoice ? (
        <>
          <MenuSeparator />
          <MenuGroup label={t('For everyone in the channel')}>
            {muteItem}
            {deafenItem}
            {canMove && (
              <Submenu icon={<ArrowRight size={16} />} label={t('Move to…')}>
                {otherVoiceChannels.map((channel) => (
                  <MenuItem
                    key={channel.id}
                    icon={<Volume2 size={16} />}
                    onSelect={() => sendWs('MoveVoiceMember', { request_id: createSecureId(), target_user_id: userId, channel_id: channel.id })}
                  >
                    {channel.name}
                  </MenuItem>
                ))}
              </Submenu>
            )}
            {canDisconnect && (
              <MenuItem danger icon={<PhoneOff size={16} />} onSelect={() => sendWs('DisconnectVoiceMember', { target_user_id: userId })}>{t('Disconnect')}</MenuItem>
            )}
          </MenuGroup>
          {(rolesItem || reportItem || moderationItems) && (
            <>
              <MenuSeparator />
              <Submenu icon={<Shield size={16} />} label={t('Roles and moderation')}>{serverItems}</Submenu>
            </>
          )}
        </>
      ) : serverItems}
      <MenuSeparator />
      {friend && !serverId && (
        <MenuItem danger icon={<UserMinus size={16} />} onSelect={() => onDialog({ kind: 'remove-friend', friend })}>{t('Remove friend…')}</MenuItem>
      )}
      {blocked ? (
        <MenuItem icon={<CircleSlash size={16} />} onSelect={() => { void unblockWithNotice(member) }}>{t('Unblock')}</MenuItem>
      ) : (
        <MenuItem danger icon={<CircleSlash size={16} />} onSelect={() => onDialog({ kind: 'block', userId, username, avatarUrl: member.avatar_url ?? null })}>{t('Block…')}</MenuItem>
      )}
    </Menu>
  )
}

/** How loud the person is for the viewer alone. */
function VoiceVolume({ userId, username }: { userId: string; username: string }) {
  const read = () => getRemotePlaybackVolume(readRemotePlaybackVolumes(), 'voice', userId)
  const [volume, setVolume] = useState(read)
  const muted = volume === 0
  return (
    <>
      <div className="menu-slider" title={t('Only affects what you hear')}>
        <Volume2 size={16} aria-hidden="true" />
        <input
          type="range"
          min={0}
          max={remoteVoiceVolumeLimit()}
          step={5}
          value={volume}
          aria-label={t('Voice volume for {{username}}', { username })}
          onChange={(event) => { saveVoiceVolume(userId, Number(event.target.value)); setVolume(read()) }}
        />
        <span>{volume}%</span>
      </div>
      <MenuItem
        icon={muted ? <Volume2 size={16} /> : <VolumeX size={16} />}
        staysOpen
        onSelect={() => { setVoiceMutedForMe(userId, !muted); setVolume(read()) }}
      >
        {muted ? t('Unmute for me') : t('Mute for me')}
      </MenuItem>
    </>
  )
}
