export type ServerSettingsDraft = {
    name: string
    description: string
    /** `undefined`: icon untouched; `null`: icon removed; string: new icon data URL. */
    icon: string | null | undefined
}

export type ServerSettingsSaved = {
    name: string
    description?: string | null
    icon_url?: string | null
}

export type ServerSettingsUpdate = { name?: string; description?: string; icon_url?: string; clear_icon?: boolean }

/** What the Overview tab would save; empty when the draft matches the saved server. */
export function serverSettingsUpdate(draft: ServerSettingsDraft, saved: ServerSettingsSaved): ServerSettingsUpdate {
    const update: ServerSettingsUpdate = {}
    const name = draft.name.trim()
    if (name.length > 0 && name !== saved.name) update.name = name
    // The server stores no description for an empty one, so a cleared field is sent as "" to
    // clear it and compares equal to the saved `null` afterwards.
    const description = draft.description.trim()
    if (description !== (saved.description ?? '').trim()) update.description = description
    if (draft.icon !== undefined && draft.icon !== (saved.icon_url ?? null)) {
        if (draft.icon === null) update.clear_icon = true
        else update.icon_url = draft.icon
    }
    return update
}
