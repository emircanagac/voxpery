import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { ArrowLeft, ChevronRight, ExternalLink, X } from 'lucide-react'
import { t } from '../../i18n'
import { useBackLayers } from '../../hooks/useBackLayers'
import { SettingsActionsSlot, SettingsPageContext, type SettingsPage } from './settingsContext'

export type SettingsSectionInfo<T extends string> = {
  id: T
  label: string
  /** One line under the section's name. */
  description?: ReactNode
  icon: ReactNode
  /** Beside the name in the list: a count, or on phones the current choice. */
  badge?: ReactNode
  detail?: ReactNode
  danger?: boolean
}

export type SettingsLink = {
  id: string
  label: string
  icon: ReactNode
  danger?: boolean
  external?: boolean
  title?: string
  onSelect: () => void
}

export type SettingsWindowProps<T extends string> = {
  /** The dialog's name; also the title of the list on phones. */
  label: string
  sectionsLabel: string
  identity: { picture: ReactNode; name: string; subtitle: ReactNode }
  sections: readonly SettingsSectionInfo<T>[]
  /** `null` shows the list of sections; only phones have it. */
  active: T | null
  onSelect: (section: T | null) => void
  onClose: () => void
  /** Links below the sections. */
  links?: readonly SettingsLink[]
  /** On phones this section is the card above the list, with this second line. */
  phoneCard?: { section: T; subtitle: ReactNode }
  /** Rows at the top of the phone list that open something other than a section. */
  phoneRows?: readonly (SettingsLink & { detail?: ReactNode })[]
  compact: boolean
  className?: string
  modalRef?: RefObject<HTMLDivElement | null>
  /** An id of a menu that belongs to the dialog, while it is open. */
  ownsId?: string
  /** Prompts shown over the window, inside its focus trap. */
  prompt?: ReactNode
  children: ReactNode
}

/**
 * The frame of every settings window: the sections on the left and the open one on the right. A
 * phone shows it full screen, first as a list and then one section at a time.
 */
export default function SettingsWindow<T extends string>({
  label, sectionsLabel, identity, sections, active, onSelect, onClose, links = [], phoneCard, phoneRows = [],
  compact, className, modalRef, ownsId, prompt, children,
}: SettingsWindowProps<T>) {
  const rootRef = useRef<HTMLDivElement>(null)
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null)
  const listed = compact && sections.length > 1
  const section = sections.find((item) => item.id === active) ?? (listed ? null : sections[0])
  const showsList = !section
  const [openPage, setPage] = useState<SettingsPage | null>(null)
  const page = compact && section ? openPage : null
  const inSection = listed && !!section
  const back = page?.onBack ?? (() => (inSection ? onSelect(null) : onClose()))
  useBackLayers(compact ? 1 + Number(inSection) + Number(!!page) : 0, back)

  // The phone swaps the whole screen, so the keyboard and screen readers follow it.
  const shown = useRef(section?.id ?? null)
  useEffect(() => {
    const previous = shown.current
    shown.current = section?.id ?? null
    if (!compact || previous === shown.current) return
    const target = section ? '.settings-window__back' : `[data-settings-section="${previous}"]`
    rootRef.current?.querySelector<HTMLElement>(target)?.focus({ preventScroll: true })
  }, [compact, section])

  const close = (
    <button type="button" className="settings-window__close" onClick={onClose} aria-label={t('Close')} title={t('Close')}>
      <X size={18} aria-hidden="true" />
    </button>
  )
  const phoneRow = (key: string, icon: ReactNode, name: string, onClick: () => void, detail?: ReactNode, danger?: boolean, sectionId?: string) => (
    <button key={key} type="button" className={`settings-phone-row ${danger ? 'is-danger' : ''}`} data-settings-section={sectionId} onClick={onClick}>
      <span className="settings-row__icon" aria-hidden="true">{icon}</span>
      <span className="settings-phone-row__name">{name}</span>
      {detail && <span className="settings-phone-row__detail">{detail}</span>}
      <ChevronRight size={18} aria-hidden="true" />
    </button>
  )
  const card = phoneCard && sections.find((item) => item.id === phoneCard.section)

  return (
    <div className="modal-overlay settings-overlay" onMouseDown={onClose}>
      <div
        className={`modal settings-window ${compact ? 'is-phone' : ''} ${className ?? ''}`}
        ref={(node) => {
          rootRef.current = node
          if (modalRef) modalRef.current = node
        }}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-owns={ownsId}
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        {!compact && (
          <nav className="settings-window__nav" aria-label={sectionsLabel}>
            <div className="settings-window__identity">
              {identity.picture}
              <div className="settings-row__copy">
                <strong title={identity.name}>{identity.name}</strong>
                <small>{identity.subtitle}</small>
              </div>
            </div>
            <div className="settings-window__sections">
              {sections.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`settings-nav-item ${item.danger ? 'is-danger' : ''}`}
                  aria-current={item === section ? 'true' : undefined}
                  onClick={() => onSelect(item.id)}
                >
                  {item.icon}
                  <span>{item.label}</span>
                  {item.badge}
                </button>
              ))}
            </div>
            {links.map((link) => (
              <button
                key={link.id}
                type="button"
                className={`settings-nav-item ${link.danger ? 'is-danger' : ''}`}
                title={link.title}
                onClick={link.onSelect}
              >
                {link.icon}
                <span>{link.label}</span>
                {link.external && <ExternalLink size={13} aria-hidden="true" />}
              </button>
            ))}
          </nav>
        )}
        <div className="settings-window__main">
          <header className="settings-window__header">
            {(inSection || page) && (
              <button type="button" className="settings-window__back" onClick={back} aria-label={t('Back to {{title}}', { title: page ? section!.label : label })} title={t('Back')}>
                <ArrowLeft size={20} aria-hidden="true" />
              </button>
            )}
            <div className="settings-row__copy">
              <h2>{page?.title ?? section?.label ?? label}</h2>
              {section?.description && !compact && <p>{section.description}</p>}
            </div>
            {!compact && <div className="settings-window__actions" ref={setActionsSlot} />}
            {close}
          </header>
          <div className="settings-window__content" key={section?.id ?? 'list'}>
            {showsList ? (
              <nav className="settings-phone-list" aria-label={sectionsLabel}>
                {card && (
                  <button type="button" className="settings-box settings-phone-card" data-settings-section={card.id} aria-label={card.label} onClick={() => onSelect(card.id)}>
                    {identity.picture}
                    <span className="settings-row__copy">
                      <strong>{identity.name}</strong>
                      <small>{phoneCard!.subtitle}</small>
                    </span>
                    <ChevronRight size={18} aria-hidden="true" />
                  </button>
                )}
                <div className="settings-box settings-phone-rows">
                  {phoneRows.map((row) => phoneRow(row.id, row.icon, row.label, row.onSelect, row.detail, row.danger))}
                  {sections.filter((item) => item !== card).map((item) => (
                    phoneRow(item.id, item.icon, item.label, () => onSelect(item.id), item.badge ?? item.detail, item.danger, item.id)
                  ))}
                </div>
                {links.map((link) => (
                  <div key={link.id} className="settings-box settings-phone-rows">
                    {phoneRow(link.id, link.icon, link.label, link.onSelect, undefined, link.danger)}
                  </div>
                ))}
              </nav>
            ) : (
              <SettingsPageContext value={setPage}>
                <SettingsActionsSlot value={actionsSlot}>{children}</SettingsActionsSlot>
              </SettingsPageContext>
            )}
          </div>
          {compact && <div className="settings-window__actions" ref={setActionsSlot} />}
        </div>
        {prompt}
      </div>
    </div>
  )
}
