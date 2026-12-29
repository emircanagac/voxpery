import type { ReactNode } from 'react'
import {
  ArrowDownUp, Ban, Bot, Clock, Crown, Flag, FolderCog, FolderMinus, FolderPlus, Hash, HeadphoneOff, Headphones, KeyRound,
  Link2, ListChecks, ListPlus, ListX, LogOut, MessageSquareOff, Mic, MicOff, MoveRight, Pencil, PhoneOff, Pin,
  PinOff, Settings2, Shield, ShieldAlert, ShieldMinus, ShieldPlus, Siren, Trash2, UserCog, UserRoundCheck, UserX,
  type LucideIcon,
} from 'lucide-react'
import type { AuditLogEntry } from '../../../api'
import { t } from '../../../i18n'
import { tRich } from '../../../i18nRich'
import { raidEventLabel, raidEventSummary, readableEventName } from '../../../moderationEventText'

type Details = Record<string, unknown> | null | undefined
/** What an entry is about, by color: something taken away or refused, something added, a person, the rest. */
type AuditTone = 'bad' | 'good' | 'people' | 'plain'

/** Every action the server writes to a server's audit log, as the filter lists them. */
export const AUDIT_ACTIONS: { value: string; label: string; icon: LucideIcon; tone: AuditTone }[] = [
  { value: 'member_ban', label: t('Members: ban'), icon: Ban, tone: 'bad' },
  { value: 'member_unban', label: t('Members: unban'), icon: UserRoundCheck, tone: 'good' },
  { value: 'member_kick', label: t('Members: kick'), icon: UserX, tone: 'bad' },
  { value: 'member_timeout_create', label: t('Members: timeout'), icon: Clock, tone: 'bad' },
  { value: 'member_timeout_clear', label: t('Members: remove timeout'), icon: Clock, tone: 'good' },
  { value: 'member_role_change', label: t('Members: roles'), icon: UserCog, tone: 'people' },
  { value: 'message_edit', label: t('Messages: edit'), icon: Pencil, tone: 'plain' },
  { value: 'message_delete', label: t('Messages: delete'), icon: Trash2, tone: 'bad' },
  { value: 'message_pin', label: t('Messages: pin'), icon: Pin, tone: 'plain' },
  { value: 'message_unpin', label: t('Messages: unpin'), icon: PinOff, tone: 'plain' },
  { value: 'report_resolve', label: t('Reports: resolve'), icon: Flag, tone: 'good' },
  { value: 'channel_create', label: t('Channels: create'), icon: Hash, tone: 'good' },
  { value: 'channel_update', label: t('Channels: edit'), icon: Hash, tone: 'plain' },
  { value: 'channel_delete', label: t('Channels: delete'), icon: Trash2, tone: 'bad' },
  { value: 'channel_reorder', label: t('Channels: reorder'), icon: ArrowDownUp, tone: 'plain' },
  { value: 'category_create', label: t('Categories: create'), icon: FolderPlus, tone: 'good' },
  { value: 'category_rename', label: t('Categories: rename'), icon: FolderCog, tone: 'plain' },
  { value: 'category_delete', label: t('Categories: delete'), icon: FolderMinus, tone: 'bad' },
  { value: 'category_reorder', label: t('Categories: reorder'), icon: ArrowDownUp, tone: 'plain' },
  { value: 'role_create', label: t('Roles: create'), icon: ShieldPlus, tone: 'good' },
  { value: 'role_update', label: t('Roles: edit'), icon: Shield, tone: 'people' },
  { value: 'role_reorder', label: t('Roles: reorder'), icon: ArrowDownUp, tone: 'plain' },
  { value: 'role_delete', label: t('Roles: delete'), icon: ShieldMinus, tone: 'bad' },
  { value: 'channel_override_update', label: t('Permissions: channel override'), icon: KeyRound, tone: 'people' },
  { value: 'channel_override_delete', label: t('Permissions: remove channel override'), icon: KeyRound, tone: 'plain' },
  { value: 'category_override_update', label: t('Permissions: category override'), icon: KeyRound, tone: 'people' },
  { value: 'category_override_delete', label: t('Permissions: remove category override'), icon: KeyRound, tone: 'plain' },
  { value: 'voice_member_mute', label: t('Voice: server mute'), icon: MicOff, tone: 'bad' },
  { value: 'voice_member_unmute', label: t('Voice: server unmute'), icon: Mic, tone: 'good' },
  { value: 'voice_member_deafen', label: t('Voice: server deafen'), icon: HeadphoneOff, tone: 'bad' },
  { value: 'voice_member_undeafen', label: t('Voice: server undeafen'), icon: Headphones, tone: 'good' },
  { value: 'voice_member_disconnect', label: t('Voice: disconnect'), icon: PhoneOff, tone: 'bad' },
  { value: 'voice_member_move', label: t('Voice: move'), icon: MoveRight, tone: 'plain' },
  { value: 'automod_message_block', label: t('AutoMod: blocked message'), icon: MessageSquareOff, tone: 'bad' },
  { value: 'automod_rule_create', label: t('AutoMod: create rule'), icon: ShieldAlert, tone: 'good' },
  { value: 'automod_rule_update', label: t('AutoMod: edit rule'), icon: ShieldAlert, tone: 'plain' },
  { value: 'automod_rule_delete', label: t('AutoMod: delete rule'), icon: ShieldAlert, tone: 'bad' },
  { value: 'raid_message_burst', label: t('Raid alerts: message burst'), icon: Siren, tone: 'bad' },
  { value: 'raid_invite_spike', label: t('Raid alerts: invite spike'), icon: Siren, tone: 'bad' },
  { value: 'raid_join_burst', label: t('Raid alerts: rapid joins'), icon: Siren, tone: 'bad' },
  { value: 'raid_new_account_join_burst', label: t('Raid alerts: rapid new-account joins'), icon: Siren, tone: 'bad' },
  { value: 'server_update', label: t('Server: settings'), icon: Settings2, tone: 'plain' },
  { value: 'invite_rotate', label: t('Server: reset invite link'), icon: Link2, tone: 'plain' },
  { value: 'invite_create', label: t('Server: create invite link'), icon: Link2, tone: 'good' },
  { value: 'invite_delete', label: t('Server: remove invite link'), icon: Link2, tone: 'bad' },
  { value: 'ownership_offer', label: t('Ownership: offer'), icon: Crown, tone: 'people' },
  { value: 'ownership_offer_withdraw', label: t('Ownership: withdraw offer'), icon: Crown, tone: 'plain' },
  { value: 'ownership_offer_decline', label: t('Ownership: decline offer'), icon: Crown, tone: 'plain' },
  { value: 'ownership_transfer', label: t('Ownership: transfer'), icon: Crown, tone: 'people' },
  { value: 'bot_create', label: t('Bots: create'), icon: Bot, tone: 'good' },
  { value: 'bot_token_reset', label: t('Bots: reset token'), icon: Bot, tone: 'plain' },
  { value: 'bot_delete', label: t('Bots: delete'), icon: Bot, tone: 'bad' },
  { value: 'server_onboarding_update', label: t('Server: welcome guide'), icon: ListChecks, tone: 'plain' },
  { value: 'server_rule_create', label: t('Server: add rule'), icon: ListPlus, tone: 'good' },
  { value: 'server_rule_delete', label: t('Server: delete rule'), icon: ListX, tone: 'bad' },
]

const looks = new Map(AUDIT_ACTIONS.map((action) => [action.value, action]))
// Entries from before v0.8.0 call every channel edit a rename.
looks.set('channel_rename', looks.get('channel_update')!)

export function auditLook(action: string): { icon: LucideIcon; tone: AuditTone } {
  return looks.get(action) ?? { icon: LogOut, tone: 'plain' }
}

const PERMISSION_LABELS: Record<string, string> = {
  VIEW_SERVER: t('View server'),
  MANAGE_SERVER: t('Full admin'),
  MANAGE_ROLES: t('Manage roles'),
  MANAGE_CHANNELS: t('Manage channels'),
  KICK_MEMBERS: t('Kick members'),
  BAN_MEMBERS: t('Ban members'),
  VIEW_AUDIT_LOG: t('View audit log'),
  SEND_MESSAGES: t('Send messages'),
  MANAGE_MESSAGES: t('Manage messages'),
  MANAGE_PINS: t('Manage pins'),
  CONNECT_VOICE: t('Connect voice'),
  MUTE_MEMBERS: t('Mute members'),
  DEAFEN_MEMBERS: t('Deafen members'),
  MOVE_MEMBERS: t('Move members'),
}

const TIMEOUT_LABELS: Record<number, string> = {
  5: t('5 minutes'),
  60: t('1 hour'),
  1440: t('24 hours'),
  10080: t('7 days'),
}

const durationText = (minutes: number) => TIMEOUT_LABELS[minutes] ?? t('{{count}} minutes', { count: minutes })

function textOf(details: Details, key: string) {
  const value = details?.[key]
  return typeof value === 'string' && value.trim() ? value : null
}

function permissionNames(value: unknown) {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string')
    .map((name) => PERMISSION_LABELS[name] ?? readableEventName(name.toLowerCase()))
}

const joined = (parts: (string | null | false | undefined)[]) => parts.filter(Boolean).join(' · ') || null

/** What a channel edit changed. Entries from before v0.8.0 carry no list. */
function channelChanges(details: Details) {
  if (Array.isArray(details?.changes)) return details.changes.filter((item): item is string => typeof item === 'string')
  return ['name', 'description', 'category'].filter((key) => (
    details && (`old_${key}` in details || `new_${key}` in details)
    && (details[`old_${key}`] ?? null) !== (details[`new_${key}`] ?? null)
  ))
}

export interface AuditText {
  sentence: ReactNode
  /** A second line: what exactly changed. */
  note: string | null
}

/** An audit entry as one sentence, "nova banned troll", with the details under it. */
export function auditText(entry: AuditLogEntry, actorName: string, targetName: string | null): AuditText {
  const details = entry.details as Details
  const actor = <strong>{actorName}</strong>
  const bold = (text: string | null, fallback: string) => <strong>{text ?? fallback}</strong>
  const member = bold(targetName, t('Unknown User'))
  const who = { actor, member }
  const say = (sentence: ReactNode, note: string | null = null): AuditText => ({ sentence, note })
  const channelName = entry.channel_name ?? textOf(details, 'channel_name')
  const channel = <strong>#{channelName}</strong>
  const named = (key = 'name') => textOf(details, key)
  const hashed = (name: string | null) => <strong>{name ? `#${name}` : t('Unknown Channel')}</strong>

  switch (entry.action) {
    case 'member_ban': return say(tRich('{{actor}} banned {{member}}', who))
    case 'member_unban': return say(tRich('{{actor}} lifted the ban of {{member}}', who))
    case 'member_kick': return say(tRich('{{actor}} kicked {{member}}', who))
    case 'member_timeout_create': {
      const minutes = details?.duration_minutes
      if (typeof minutes !== 'number') return say(tRich('{{actor}} timed out {{member}}', who))
      return say(tRich('{{actor}} timed out {{member}} for {{duration}}', { ...who, duration: durationText(minutes) }))
    }
    case 'member_timeout_clear': return say(tRich('{{actor}} ended the timeout of {{member}}', who))
    case 'member_role_change': return say(tRich('{{actor}} changed the roles of {{member}}', who))
    case 'message_edit': return channelName ? say(tRich('{{actor}} edited a message in {{channel}}', { ...who, channel })) : say(tRich('{{actor}} edited a message', who))
    case 'message_delete': return channelName
      ? say(tRich('{{actor}} deleted a message of {{member}} in {{channel}}', { ...who, channel }))
      : say(tRich('{{actor}} deleted a message of {{member}}', who))
    case 'message_pin': return channelName ? say(tRich('{{actor}} pinned a message in {{channel}}', { ...who, channel })) : say(tRich('{{actor}} pinned a message', who))
    case 'message_unpin': return channelName ? say(tRich('{{actor}} unpinned a message in {{channel}}', { ...who, channel })) : say(tRich('{{actor}} unpinned a message', who))
    case 'report_resolve': return say(tRich('{{actor}} resolved a report', who))
    case 'channel_create': return say(tRich('{{actor}} created {{name}}', { ...who, name: hashed(named()) }))
    case 'channel_delete': return say(tRich('{{actor}} deleted {{name}}', { ...who, name: hashed(named()) }))
    case 'channel_update':
    case 'channel_rename': {
      const changes = channelChanges(details)
      const oldName = named('old_name')
      const name = hashed(named('new_name') ?? oldName)
      const category = named('new_category')
      if (changes.length === 1 && changes[0] === 'name') {
        return say(tRich('{{actor}} renamed {{old}} to {{name}}', { ...who, old: hashed(oldName), name }))
      }
      if (changes.length === 1 && changes[0] === 'category') {
        return category
          ? say(tRich('{{actor}} moved {{name}} to {{category}}', { ...who, name, category: <strong>{category}</strong> }))
          : say(tRich('{{actor}} moved {{name}} out of its category', { ...who, name }))
      }
      return say(tRich('{{actor}} edited {{name}}', { ...who, name }), joined([
        changes.includes('name') && (oldName ? t('renamed from #{{name}}', { name: oldName }) : t('renamed')),
        changes.includes('description') && t('description changed'),
        changes.includes('category') && (category ? t('moved to {{category}}', { category }) : t('moved out of its category')),
      ]))
    }
    case 'channel_reorder': {
      const count = Array.isArray(details?.channels) ? details.channels.length : 0
      return say(tRich('{{actor}} reordered the channels', who), count === 0 ? null
        : count === 1 ? t('{{count}} channel moved', { count }) : t('{{count}} channels moved', { count }))
    }
    case 'category_create': return say(tRich('{{actor}} created the category {{name}}', { ...who, name: bold(named(), t('Unknown category')) }))
    case 'category_delete': return say(tRich('{{actor}} deleted the category {{name}}', { ...who, name: bold(named(), t('Unknown category')) }))
    case 'category_rename': return say(tRich('{{actor}} renamed the category {{old}} to {{name}}', { ...who,
      old: bold(named('old_name'), t('Unknown category')), name: bold(named('new_name'), t('Unknown category')),
    }))
    case 'category_reorder': return say(tRich('{{actor}} reordered the categories', who))
    case 'role_create': return say(tRich('{{actor}} created the role {{name}}', { ...who, name: bold(named(), t('Unknown role')) }), permissionNames(details?.permissions).join(', ') || null)
    case 'role_delete': return say(tRich('{{actor}} deleted the role {{name}}', { ...who, name: bold(named(), t('Unknown role')) }))
    case 'role_update': {
      const permissions = details?.permissions as Record<string, unknown> | undefined
      const added = permissionNames(permissions?.added).join(', ')
      const removed = permissionNames(permissions?.removed).join(', ')
      const oldName = named('new_name') && named('old_name')
      return say(tRich('{{actor}} edited the role {{name}}', { ...who, name: bold(named(), t('Unknown role')) }), joined([
        oldName && t('renamed from {{name}}', { name: oldName }),
        details && 'new_color' in details && t('color changed'),
        added && t('granted {{permissions}}', { permissions: added }),
        removed && t('revoked {{permissions}}', { permissions: removed }),
      ]))
    }
    case 'role_reorder': return say(tRich('{{actor}} reordered the roles', who))
    case 'channel_override_update':
    case 'category_override_update':
    case 'channel_override_delete':
    case 'category_override_delete': {
      const role = bold(named('role_name'), t('Unknown role'))
      const place = <strong>{entry.action.startsWith('channel_')
        ? (channelName ? `#${channelName}` : t('a channel'))
        : (named('category') ?? t('a category'))}</strong>
      if (entry.action.endsWith('_delete')) return say(tRich('{{actor}} removed the special permissions of {{role}} in {{place}}', { ...who, role, place }))
      const allow = permissionNames(details?.allow).join(', ')
      const deny = permissionNames(details?.deny).join(', ')
      return say(tRich('{{actor}} changed the permissions of {{role}} in {{place}}', { ...who, role, place }), joined([
        allow && t('allowed: {{permissions}}', { permissions: allow }),
        deny && t('denied: {{permissions}}', { permissions: deny }),
      ]))
    }
    case 'voice_member_mute': return say(tRich('{{actor}} muted {{member}} for everyone', who))
    case 'voice_member_unmute': return say(tRich('{{actor}} unmuted {{member}} for everyone', who))
    case 'voice_member_deafen': return say(tRich('{{actor}} deafened {{member}}', who))
    case 'voice_member_undeafen': return say(tRich('{{actor}} let {{member}} hear again', who))
    case 'voice_member_disconnect': return say(tRich('{{actor}} disconnected {{member}} from voice', who))
    case 'voice_member_move': return say(tRich('{{actor}} moved {{member}} from {{source}} to {{destination}}', { ...who,
      source: bold(named('source_channel_name'), t('Unknown channel')),
      destination: bold(named('destination_channel_name') ?? entry.channel_name, t('Unknown channel')),
    }))
    case 'automod_message_block': {
      const rule = named('rule_name')
      const note = rule ? t('rule: {{rule}}', { rule }) : null
      return channelName
        ? say(tRich('AutoMod blocked a message of {{actor}} in {{channel}}', { ...who, channel }), note)
        : say(tRich('AutoMod blocked a message of {{actor}}', who), note)
    }
    case 'automod_rule_create': return say(tRich('{{actor}} added the filter {{name}}', { ...who, name: bold(named(), t('Unknown rule')) }))
    case 'automod_rule_update': return say(tRich('{{actor}} edited the filter {{name}}', { ...who, name: bold(named(), t('Unknown rule')) }))
    case 'automod_rule_delete': return say(tRich('{{actor}} deleted the filter {{name}}', { ...who, name: bold(named(), t('Unknown rule')) }))
    case 'server_update': return say(tRich('{{actor}} updated the server settings', who))
    case 'invite_rotate': return say(tRich('{{actor}} reset the invite link', who))
    case 'invite_create': {
      const minutes = details?.expires_in_minutes
      const limit = details?.max_uses
      return say(tRich('{{actor}} created an invite link', who), joined([
        typeof minutes === 'number' && t('expires after {{duration}}', { duration: durationText(minutes) }),
        typeof limit === 'number' && (limit === 1 ? t('for {{count}} person', { count: limit }) : t('for {{count}} people', { count: limit })),
      ]))
    }
    case 'invite_delete': return say(tRich('{{actor}} removed an invite link', who))
    case 'ownership_offer': return say(tRich('{{actor}} offered the server to {{member}}', who))
    case 'ownership_offer_withdraw': return say(tRich('{{actor}} withdrew the offer of the server to {{member}}', who))
    case 'ownership_offer_decline': return say(tRich('{{actor}} declined to own the server', who))
    case 'ownership_transfer': return say(tRich('{{actor}} took the server over from {{member}}', who))
    case 'bot_create': return say(tRich('{{actor}} created the bot {{name}}', { ...who, name: bold(named(), t('Unknown bot')) }))
    case 'bot_token_reset': return say(tRich('{{actor}} reset the token of the bot {{name}}', { ...who, name: bold(named(), t('Unknown bot')) }))
    case 'bot_delete': return say(tRich('{{actor}} deleted the bot {{name}}', { ...who, name: bold(named(), t('Unknown bot')) }))
    case 'server_onboarding_update': return say(tRich('{{actor}} updated the welcome guide', who))
    case 'server_rule_create': return say(tRich('{{actor}} added a server rule', who))
    case 'server_rule_delete': return say(tRich('{{actor}} deleted a server rule', who))
    default: {
      const place = channelName && t('in {{channel}}', { channel: `#${channelName}` })
      if (entry.action.startsWith('raid_')) {
        return { sentence: raidEventLabel(entry.action), note: joined([raidEventSummary(entry.action, details), place]) }
      }
      return { sentence: <>{actor} · {readableEventName(entry.action)}{targetName && <> · {member}</>}</>, note: place || null }
    }
  }
}

/** Entries that follow each other, by one person and of one kind, folded into one row. */
export function groupAuditEntries(entries: AuditLogEntry[]): { day: string; groups: AuditLogEntry[][] }[] {
  const days: { day: string; groups: AuditLogEntry[][] }[] = []
  for (const entry of entries) {
    const day = new Date(entry.at).toDateString()
    if (days.at(-1)?.day !== day) days.push({ day, groups: [] })
    const { groups } = days.at(-1)!
    const last = groups.at(-1)
    if (last && last[0].action === entry.action && last[0].actor_id === entry.actor_id) last.push(entry)
    else groups.push([entry])
  }
  return days
}
