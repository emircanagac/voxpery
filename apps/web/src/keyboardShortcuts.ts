import { t } from './i18n'
import { formatGlobalMuteShortcut } from './globalMuteShortcut'

type Shortcut = { keys: string[]; action: string }

export const isMacPlatform = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** The keyboard shortcut list (Ctrl+/), in three sections. */
export function keyboardShortcutSections(mac: boolean, muteShortcut: string | null): Array<{ title: string; shortcuts: Shortcut[] }> {
  const ctrl = mac ? 'Cmd' : 'Ctrl'
  const alt = mac ? 'Option' : 'Alt'
  return [
    {
      title: t('Navigation'),
      shortcuts: [
        { keys: [ctrl, 'K'], action: t('Search servers, channels and direct messages') },
        { keys: [alt, '↑ / ↓'], action: t('Previous or next channel') },
        { keys: [alt, 'Shift', '↑ / ↓'], action: t('Previous or next unread channel') },
        { keys: ['Shift', 'Esc'], action: t('Mark the open channel read') },
        { keys: [ctrl, '/'], action: t('Show keyboard shortcuts') },
      ],
    },
    {
      title: t('Messages'),
      shortcuts: [
        { keys: ['Enter'], action: t('Send the message') },
        { keys: ['Shift', 'Enter'], action: t('New line') },
        { keys: ['↑'], action: t('Edit your last message (in an empty message box)') },
        { keys: ['Esc'], action: t('Cancel a reply or an edit') },
      ],
    },
    {
      title: t('Voice'),
      shortcuts: [
        {
          keys: muteShortcut ? formatGlobalMuteShortcut(muteShortcut).split('+') : [t('Not assigned')],
          action: t('Mute or unmute the microphone (set in Settings > Voice & Microphone)'),
        },
      ],
    },
  ]
}
