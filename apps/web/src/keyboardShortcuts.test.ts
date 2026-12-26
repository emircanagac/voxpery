import { describe, expect, it } from 'vitest'
import { keyboardShortcutSections } from './keyboardShortcuts'

const NONE = { mute: null, deafen: null }

describe('keyboardShortcutSections', () => {
    it('lists navigation, message and voice shortcuts', () => {
        const sections = keyboardShortcutSections(false, NONE)
        expect(sections.map((section) => section.title)).toEqual(['Navigation', 'Messages', 'Voice'])
        const all = sections.flatMap((section) => section.shortcuts.map((shortcut) => `${shortcut.keys.join('+')} ${shortcut.action}`))
        expect(all).toContain('Alt+↑ / ↓ Previous or next channel')
        expect(all).toContain('Alt+Shift+↑ / ↓ Previous or next unread channel')
        expect(all).toContain('Shift+Esc Mark the open channel read')
        expect(all).toContain('Ctrl+/ Show keyboard shortcuts')
        expect(all).toContain('↑ Edit your last message (in an empty message box)')
        expect(all.some((line) => line.startsWith('Not assigned Turn sound off or on'))).toBe(true)
        expect(all).toContain('Esc Cancel a reply or an edit')
    })

    it('shows the microphone shortcut assigned in Voice & Microphone, and Mac key names on a Mac', () => {
        const voice = (mac: boolean, shortcut: string | null) => keyboardShortcutSections(mac, { mute: shortcut, deafen: null })[2].shortcuts[0].keys
        expect(voice(false, null)).toEqual(['Not assigned'])
        expect(voice(false, 'CommandOrControl+Shift+M')).toEqual(['Ctrl/Cmd', 'Shift', 'M'])
        expect(keyboardShortcutSections(true, NONE)[0].shortcuts[1].keys[0]).toBe('Option')
    })
})
