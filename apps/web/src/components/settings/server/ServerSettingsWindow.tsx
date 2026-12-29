import { useState, type RefObject } from 'react'
import { AlertTriangle, Bot, LayoutDashboard, ListChecks, ScrollText, ShieldAlert, ShieldCheck } from 'lucide-react'
import type { Channel, MemberInfo, ServerOnboardingGuide, ServerReportEntry } from '../../../api'
import { t } from '../../../i18n'
import {
  PERM_BAN_MEMBERS, PERM_MANAGE_MESSAGES, PERM_MANAGE_SERVER, PERM_VIEW_AUDIT_LOG,
} from '../../../pages/appLayoutModel'
import { outranksMember } from '../../../rolePermissions'
import { useAuthStore } from '../../../stores/auth'
import type { Server } from '../../../types'
import ServerPicture from '../../ServerPicture'
import SettingsDialog from '../SettingsDialog'
import type { SettingsSectionInfo } from '../SettingsWindow'
import ServerAuditLogSection from './ServerAuditLogSection'
import ServerBotsSection from './ServerBotsSection'
import ServerCommunitySection from './ServerCommunitySection'
import ServerDangerSection from './ServerDangerSection'
import ServerOverviewSection from './ServerOverviewSection'
import ServerRolesSection from './ServerRolesSection'
import ServerSafetySection, { type SafetyTab } from './ServerSafetySection'
import type { ServerSettingsPlace, ServerSettingsSection } from './serverSections'
import { useServerReports } from './useServerReports'

const SAFETY_TABS: readonly ServerSettingsPlace[] = ['reports', 'automod', 'bans']

type Props = {
  server: Server
  members: MemberInfo[]
  channels: Channel[]
  /** The viewer's permissions in this server. */
  permissions: number
  /** Where to open; without it phones start with the list of sections. */
  place: ServerSettingsPlace | null
  compact: boolean
  returnFocusRef: RefObject<HTMLElement | null>
  onClose: () => void
  onOpenMessage: (report: ServerReportEntry) => void
  onGuideSaved: (guide: ServerOnboardingGuide) => void
}

/** The settings of the open server; everyone sees its overview, the rest follows their permissions. */
export default function ServerSettingsWindow({
  server, members, channels, permissions, place, compact, returnFocusRef, onClose, onOpenMessage, onGuideSaved,
}: Props) {
  const userId = useAuthStore((state) => state.user?.id)
  const isOwner = server.owner_id === userId
  const can = (permission: number) => isOwner || (permissions & (PERM_MANAGE_SERVER | permission)) !== 0
  const canModerateMessages = can(PERM_MANAGE_MESSAGES)
  const canBan = can(PERM_BAN_MEMBERS)
  const canViewAudit = can(PERM_VIEW_AUDIT_LOG)
  const canListReports = canViewAudit || canBan
  const canViewSafety = canListReports || canModerateMessages

  const safetyPlace = place && SAFETY_TABS.includes(place) ? place as SafetyTab : null
  const [wanted, setWanted] = useState<ServerSettingsSection | null>(() => {
    if (safetyPlace) return 'safety'
    return place === 'invites' ? 'overview' : place as ServerSettingsSection | null
  })
  const reports = useServerReports(server.id, canListReports)

  const openReports = reports.entries?.filter((entry) => entry.status === 'open').length ?? 0
  const sections: SettingsSectionInfo<ServerSettingsSection>[] = [{
    id: 'overview',
    label: t('Overview'),
    description: isOwner ? t('Name, picture and invite link of your server.') : t('Name, description and invite link of this server.'),
    icon: <LayoutDashboard size={18} />,
  }]
  if (isOwner) {
    sections.push(
      { id: 'roles', label: t('Roles'), description: t('Who can do what. Higher roles come first.'), icon: <ShieldCheck size={18} /> },
      { id: 'community', label: t('Community'), description: t('Help new members find their way, and set the rules.'), icon: <ListChecks size={18} /> },
      { id: 'bots', label: t('Bots'), description: t('Accounts for software that reads and writes in this server.'), icon: <Bot size={18} /> },
    )
  }
  if (canViewAudit) {
    sections.push({ id: 'audit', label: t('Audit Log'), description: t('Who changed what on this server.'), icon: <ScrollText size={18} /> })
  }
  if (canViewSafety) {
    sections.push({
      id: 'safety',
      label: t('Safety'),
      description: t('Reports, automatic filters and bans.'),
      icon: <ShieldAlert size={18} />,
      badge: openReports > 0 && (
        <span className="settings-count" role="img" aria-label={openReports === 1 ? t('{{count}} open report', { count: openReports }) : t('{{count}} open reports', { count: openReports })}>
          {openReports}
        </span>
      ),
    })
  }
  if (isOwner) {
    sections.push({
      id: 'danger', label: t('Danger Zone'), description: t('Think twice here. Some of this cannot be undone.'), icon: <AlertTriangle size={18} />, danger: true,
    })
  }
  // A phone with only the overview needs no list, and a permission taken away closes its section.
  const section = sections.some((item) => item.id === wanted) ? wanted : (compact && sections.length > 1 ? null : 'overview')
  const title = canViewSafety ? t('Server settings') : t('Server information')

  return (
    <SettingsDialog
      label={title}
      sectionsLabel={t('Settings sections')}
      className="server-settings-window"
      returnFocusRef={returnFocusRef}
      compact={compact}
      identity={{ name: server.name, subtitle: title, picture: <ServerPicture server={server} className="settings-window__server" /> }}
      sections={sections}
      active={section}
      onSelect={setWanted}
      onClose={onClose}
    >
      {section === 'overview' && <ServerOverviewSection server={server} memberCount={members.length} isOwner={isOwner} canReset={can(PERM_MANAGE_SERVER) && server.invite_code !== 'voxpery'} startAtInvites={place === 'invites'} />}
      {section === 'roles' && isOwner && <ServerRolesSection serverId={server.id} members={members} compact={compact} />}
      {section === 'community' && isOwner && <ServerCommunitySection server={server} channels={channels} onGuideSaved={onGuideSaved} />}
      {section === 'bots' && isOwner && <ServerBotsSection serverId={server.id} />}
      {section === 'audit' && canViewAudit && <ServerAuditLogSection serverId={server.id} members={members} />}
      {section === 'safety' && canViewSafety && (
        <ServerSafetySection
          serverId={server.id}
          initialTab={safetyPlace}
          reports={reports}
          canListReports={canListReports}
          canModerateMessages={canModerateMessages}
          canBan={canBan}
          canTimeOut={(memberId) => canModerateMessages && outranksMember(members, server.owner_id, userId, memberId)}
          onOpenMessage={onOpenMessage}
        />
      )}
      {section === 'danger' && isOwner && <ServerDangerSection server={server} members={members} onDeleted={onClose} />}
    </SettingsDialog>
  )
}
