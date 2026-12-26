import type { SafetyTab } from './ServerSafetySection'

export type ServerSettingsSection = 'overview' | 'roles' | 'community' | 'audit' | 'safety' | 'danger'
/** A section, or one of the tabs inside Safety. */
export type ServerSettingsPlace = ServerSettingsSection | SafetyTab
