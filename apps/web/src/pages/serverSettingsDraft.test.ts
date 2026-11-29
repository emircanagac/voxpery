import { describe, expect, it } from 'vitest'
import { serverSettingsUpdate } from './serverSettingsDraft'

const saved = { name: 'LINUX', description: 'Old text', icon_url: '/icon.png' }
const draft = { name: 'LINUX', description: 'Old text', icon: undefined }

describe('serverSettingsUpdate', () => {
    it('has nothing to save when the draft matches the server', () => {
        expect(serverSettingsUpdate(draft, saved)).toEqual({})
        expect(serverSettingsUpdate({ ...draft, name: ' LINUX ', description: 'Old text  ' }, saved)).toEqual({})
    })

    it('clears a removed description and then counts it as saved', () => {
        expect(serverSettingsUpdate({ ...draft, description: '' }, saved)).toEqual({ description: '' })
        // After saving, the server returns no description: the empty draft is no change any more.
        expect(serverSettingsUpdate({ ...draft, description: '' }, { ...saved, description: null })).toEqual({})
        expect(serverSettingsUpdate({ ...draft, description: '   ' }, { ...saved, description: null })).toEqual({})
    })

    it('sends a changed name, description and icon', () => {
        expect(serverSettingsUpdate({ name: ' Linux crew ', description: ' New ', icon: 'data:image/png;base64,AA' }, saved))
            .toEqual({ name: 'Linux crew', description: 'New', icon_url: 'data:image/png;base64,AA' })
        expect(serverSettingsUpdate({ ...draft, icon: null }, saved)).toEqual({ clear_icon: true })
        expect(serverSettingsUpdate({ ...draft, icon: null }, { ...saved, icon_url: null })).toEqual({})
    })

    it('ignores an emptied name, which the form does not allow to save', () => {
        expect(serverSettingsUpdate({ ...draft, name: '   ' }, saved)).toEqual({})
    })
})
