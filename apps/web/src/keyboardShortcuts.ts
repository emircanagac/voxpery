import { formatGlobalMuteShortcut } from './globalMuteShortcut'

type Shortcut = { keys: string[]; action: string }

export const isMacPlatform = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** The keyboard shortcut list (Ctrl+/), in three sections. */
export function keyboardShortcutSections(mac: boolean, muteShortcut: string | null): Array<{ title: string; shortcuts: Shortcut[] }> {
  const ctrl = mac ? 'Cmd' : 'Ctrl'
  const alt = mac ? 'Option' : 'Alt'
  return [
    {
      title: 'Navigation',
      shortcuts: [
        { keys: [ctrl, 'K'], action: 'Search servers, channels and direct messages' },
        { keys: [alt, '↑ / ↓'], action: 'Previous or next channel' },
        { keys: [alt, 'Shift', '↑ / ↓'], action: 'Previous or next unread channel' },
        { keys: ['Shift', 'Esc'], action: 'Mark the open channel read' },
        { keys: [ctrl, '/'], action: 'Show keyboard shortcuts' },
      ],
    },
    {
      title: 'Messages',
      shortcuts: [
        { keys: ['Enter'], action: 'Send the message' },
        { keys: ['Shift', 'Enter'], action: 'New line' },
        { keys: ['↑'], action: 'Edit your last message (in an empty message box)' },
        { keys: ['Esc'], action: 'Cancel a reply or an edit' },
      ],
    },
    {
      title: 'Voice',
      shortcuts: [
        {
          keys: muteShortcut ? formatGlobalMuteShortcut(muteShortcut).split('+') : ['Not assigned'],
          action: 'Mute or unmute the microphone (set in Settings > Voice & Audio)',
        },
      ],
    },
  ]
}
