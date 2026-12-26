import { t } from '../i18n'
import { createPortal } from 'react-dom'
import { getStoredVoiceShortcut } from '../voiceShortcuts'
import { isMacPlatform, keyboardShortcutSections } from '../keyboardShortcuts'
import ModalSurface from './ModalSurface'

export default function KeyboardShortcutsDialog({ onClose }: { onClose: () => void }) {
  const sections = keyboardShortcutSections(isMacPlatform(), { mute: getStoredVoiceShortcut('mute'), deafen: getStoredVoiceShortcut('deafen') })
  return createPortal(
    <div className="modal-overlay" onClick={onClose}>
      <ModalSurface name={t('Keyboard shortcuts')} className="modal keyboard-shortcuts-modal" onClick={(event) => event.stopPropagation()} onEscape={onClose}>
        <h2>{t('Keyboard shortcuts')}</h2>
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
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('Close')}</button>
        </div>
      </ModalSurface>
    </div>,
    document.body,
  )
}
