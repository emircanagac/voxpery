import { Settings, UserPlus, Users } from 'lucide-react'
import type { DmChannel, DmMember } from '../api/contracts'
import { isActiveFriend } from '../friendsList'
import { useConnectionLost } from '../hooks/useConnectionLost'
import { t } from '../i18n'
import { pointerAnchor } from '../menuAnchor'
import { presenceLabel } from '../pages/homeSocialModel'
import { FRIENDS_PLACE, openPersonMenu, openProfile } from '../stores/people'
import { MAX_GROUP_DM_MEMBERS } from './DmFriendPicker'
import PersonAvatar from './PersonAvatar'

const byName = (a: DmMember, b: DmMember) => a.username.localeCompare(b.username)

function MemberSection({ label, members, ownerId }: { label: string; members: DmMember[]; ownerId?: string | null }) {
  if (members.length === 0) return null
  return (
    <section aria-label={`${label} — ${members.length}`}>
      <h3 className="group-panel__heading">{label} <span className="friends-count">{members.length}</span></h3>
      <ul className="group-panel__list">
        {members.map((member) => {
          const person = { user_id: member.id, username: member.username, avatar_url: member.avatar_url, status: member.status, role: '' }
          return (
            <li key={member.id}>
              <button
                type="button"
                className={`group-panel__person${isActiveFriend(member) ? '' : ' is-offline'}`}
                aria-haspopup="dialog"
                onClick={() => openProfile(person, FRIENDS_PLACE)}
                onContextMenu={(event) => {
                  event.preventDefault()
                  openPersonMenu(person, FRIENDS_PLACE, pointerAnchor(event))
                }}
              >
                <PersonAvatar username={member.username} avatarUrl={member.avatar_url} status={member.status} />
                <span className="group-panel__name" title={member.username}>{member.username}</span>
                {member.id === ownerId && <span className="group-panel__owner">{t('Owner')}</span>}
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** The people of the open group, beside the conversation. Every member may add friends and open the settings, which show each one what they may do. */
export default function GroupPanel({ channel, onDialog }: {
  channel: DmChannel
  onDialog: (kind: 'settings' | 'add') => void
}) {
  const members = [...(channel.members ?? [])].sort(byName)
  const full = members.length >= MAX_GROUP_DM_MEMBERS
  return (
    <section className="dm-peer group-panel" aria-label={t('Members of {{group}}', { group: channel.peer_username })}>
      <div className="dm-peer-avatar" aria-hidden="true"><Users size={32} /></div>
      <h2 className="dm-peer-name">{channel.peer_username}</h2>
      <div className="dm-peer-status">
        {members.length === 1 ? t('{{count}} member', { count: 1 }) : t('{{count}} members', { count: members.length })}
      </div>
      <div className="group-panel__actions">
        <button type="button" className="btn btn-primary btn-sm" disabled={full} title={full ? t('This group is full') : t('Add members')} onClick={() => onDialog('add')}>
          <UserPlus size={15} aria-hidden="true" />{t('Add')}
        </button>
        <button type="button" className="btn btn-secondary btn-sm" title={t('Group settings')} onClick={() => onDialog('settings')}>
          <Settings size={15} aria-hidden="true" />{t('Settings')}
        </button>
      </div>
      <MemberSection label={t('Online')} members={members.filter(isActiveFriend)} ownerId={channel.owner_id} />
      <MemberSection label={presenceLabel('offline', useConnectionLost())} members={members.filter((member) => !isActiveFriend(member))} ownerId={channel.owner_id} />
    </section>
  )
}
