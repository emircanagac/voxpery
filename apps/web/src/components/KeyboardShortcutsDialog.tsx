import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { t } from '../i18n'
import { getStoredVoiceShortcut } from '../voiceShortcuts'
import { isMacPlatform, keyboardShortcutSections } from '../keyboardShortcuts'
import ModalSurface from './ModalSurface'

export default function KeyboardShortcutsDialog({ onClose }: { onClose: () => void }) {
  const mac = isMacPlatform()
  const [navigation, ...rest] = keyboardShortcutSections(mac, { mute: getStoredVoiceShortcut('mute'), deafen: getStoredVoiceShortcut('deafen') })
  return createPortal(
    <div className="modal-overlay" onClick={onClose}>
      <ModalSurface name={t('Keyboard shortcuts')} className="modal form-dialog keyboard-shortcuts-modal" onClick={(event) => event.stopPropagation()} onEscape={onClose}>
        <header className="form-dialog__header">
          <div>
            <h2>{t('Keyboard shortcuts')}</h2>
            <p>{t('Press {{key}} and / anywhere to open this.', { key: mac ? 'Cmd' : 'Ctrl' })}</p>
          </div>
          <button type="button" className="settings-window__close" aria-label={t('Close')} onClick={onClose}><X size={18} aria-hidden="true" /></button>
        </header>
        <div className="keyboard-shortcuts-columns">
          {[[navigation], rest].map((sections) => (
            <div key={sections[0].title}>
              {sections.map((section) => (
                <section key={section.title} className="keyboard-shortcuts-section" aria-label={section.title}>
                  <h3>{section.title}</h3>
                  <dl>
                    {section.shortcuts.map((shortcut) => (
                      <div key={shortcut.action} className="keyboard-shortcuts-row">
                        <dt>{shortcut.action}</dt>
                        <dd>{shortcut.keys.map((key) => <kbd key={key}>{key}</kbd>)}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}
            </div>
          ))}
        </div>
      </ModalSurface>
    </div>,
    document.body,
  )
}
