import type { SafetyTab } from './ServerSafetySection'

export type ServerSettingsSection = 'overview' | 'roles' | 'community' | 'bots' | 'audit' | 'safety' | 'danger'
/** A section, one of the tabs inside Safety, or the limited invites inside the overview. */
export type ServerSettingsPlace = ServerSettingsSection | SafetyTab | 'invites'
