import { describe, expect, it } from 'vitest'
import { keyboardShortcutSections } from './keyboardShortcuts'

describe('keyboardShortcutSections', () => {
    it('lists navigation, message and voice shortcuts', () => {
        const sections = keyboardShortcutSections(false, null)
        expect(sections.map((section) => section.title)).toEqual(['Navigation', 'Messages', 'Voice'])
        const all = sections.flatMap((section) => section.shortcuts.map((shortcut) => `${shortcut.keys.join('+')} ${shortcut.action}`))
        expect(all).toContain('Alt+↑ / ↓ Previous or next channel')
        expect(all).toContain('Alt+Shift+↑ / ↓ Previous or next unread channel')
        expect(all).toContain('Shift+Esc Mark the open channel read')
        expect(all).toContain('Ctrl+/ Show keyboard shortcuts')
        expect(all).toContain('↑ Edit your last message (in an empty message box)')
        expect(all).toContain('Esc Cancel a reply or an edit')
    })

    it('shows the microphone shortcut assigned in Voice & Microphone, and Mac key names on a Mac', () => {
        const voice = (mac: boolean, shortcut: string | null) => keyboardShortcutSections(mac, shortcut)[2].shortcuts[0].keys
        expect(voice(false, null)).toEqual(['Not assigned'])
        expect(voice(false, 'CommandOrControl+Shift+M')).toEqual(['Ctrl/Cmd', 'Shift', 'M'])
        expect(keyboardShortcutSections(true, null)[0].shortcuts[1].keys[0]).toBe('Option')
    })
})
