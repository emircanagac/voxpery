import { useContext, useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight } from 'lucide-react'
import AvatarImage from '../AvatarImage'
import { SettingsActionsSlot } from './settingsContext'

// The parts every settings window is made of (user, server, channel).

/** A titled box of settings. `action` sits beside the title. */
export function SettingsBox({ title, icon, action, className, children }: {
  title?: ReactNode
  icon?: ReactNode
  action?: ReactNode
  className?: string
  children: ReactNode
}) {
  const titleId = useId()
  return (
    <section className={`settings-box ${className ?? ''}`} aria-labelledby={title ? titleId : undefined}>
      {(title || action) && (
        <div className="settings-box__head">
          {title && <h4 className="settings-box__title" id={titleId}>{icon}{title}</h4>}
          {action}
        </div>
      )}
      {children}
    </section>
  )
}

/** One setting: icon tile, title, one-line explanation and its control. `below` spans the row's width. */
export function SettingsRow({ icon, title, description, children, below, danger, wrapControl }: {
  icon?: ReactNode
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
  below?: ReactNode
  danger?: boolean
  /** The control is wide, so it takes its own line sooner. */
  wrapControl?: boolean
}) {
  return (
    <div className={`settings-row ${danger ? 'is-danger' : ''} ${wrapControl ? 'is-wide-control' : ''}`}>
      {icon && <span className="settings-row__icon" aria-hidden="true">{icon}</span>}
      <div className="settings-row__copy">
        <div className="settings-row__title">{title}</div>
        {description && <div className="settings-row__desc">{description}</div>}
      </div>
      {children && <div className="settings-row__control">{children}</div>}
      {below && <div className="settings-row__below">{below}</div>}
    </div>
  )
}

export function SettingsSwitch({ checked, label, onChange, disabled, busy }: {
  checked: boolean
  label: string
  onChange: (checked: boolean) => void
  disabled?: boolean
  busy?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      className="settings-switch"
      aria-checked={checked}
      aria-label={label}
      aria-busy={busy || undefined}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  )
}

/** Moves the focus and the choice inside a radio group with the arrow keys, as native radios do. */
function moveRadio(event: KeyboardEvent<HTMLElement>) {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
  if (!step) return
  const radios = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]:not(:disabled)'))
  const index = radios.indexOf(event.target as HTMLElement)
  if (index < 0) return
  event.preventDefault()
  const next = radios[(index + step + radios.length) % radios.length]
  next.focus()
  next.click()
}

type Choice<T extends string> = {
  value: T
  label: string
  icon?: ReactNode
  description?: string
  /** A word beside the label, such as "Recommended". */
  badge?: string
  lang?: string
}

function ChoiceGroup<T extends string>({ kind, layout, label, value, options, onChange, disabled }: {
  kind: 'segmented' | 'cards'
  /** Cards below each other with a radio mark, or side by side in one row. */
  layout?: 'list' | 'row'
  label: string
  /** `null` when none of the options is in use. */
  value: T | null
  options: readonly Choice<T>[]
  onChange: (value: T) => void
  disabled?: boolean
}) {
  const none = !options.some((option) => option.value === value)
  return (
    <div className={`settings-${kind}${layout ? ` settings-${kind}--${layout}` : ''}`} role="radiogroup" aria-label={label} onKeyDown={moveRadio}>
      {options.map((option, index) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            className={`settings-${kind}__option`}
            aria-checked={selected}
            aria-label={option.description ? [option.label, option.badge].filter(Boolean).join(', ') : undefined}
            aria-description={option.description}
            tabIndex={selected || (none && index === 0) ? 0 : -1}
            lang={option.lang}
            disabled={disabled}
            onClick={() => { if (!selected) onChange(option.value) }}
          >
            {layout === 'list' && <span className="settings-cards__mark" aria-hidden="true" />}
            {option.icon}
            {option.description
              ? <span className="settings-row__copy"><strong>{option.label}{option.badge && <span className="settings-cards__badge">{option.badge}</span>}</strong><small>{option.description}</small></span>
              : option.label}
          </button>
        )
      })}
    </div>
  )
}

type ChoiceProps<T extends string> = Omit<Parameters<typeof ChoiceGroup<T>>[0], 'kind'>

/** A choice among a few options, side by side. */
export function SettingsSegmented<T extends string>(props: ChoiceProps<T>) {
  return <ChoiceGroup kind="segmented" {...props} />
}

/** A choice between options that need a line of explanation each. */
export function SettingsCards<T extends string>(props: ChoiceProps<T>) {
  return <ChoiceGroup kind="cards" {...props} />
}

/** A slider whose left part is filled up to its value. */
export function SettingsSlider({ value, label, min = 0, max = 100, valueText, onChange, className, ...rest }: {
  value: number
  label: string
  min?: number
  max?: number
  valueText?: string
  onChange: (value: number) => void
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'min' | 'max'>) {
  return (
    <input
      type="range"
      {...rest}
      className={`settings-slider ${className ?? ''}`}
      min={min}
      max={max}
      value={value}
      aria-label={label}
      aria-valuetext={valueText ?? `${value}%`}
      style={{ '--settings-slider-fill': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties}
      onChange={(event) => onChange(Number(event.target.value))}
    />
  )
}

export function SettingsButton({ tone, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: 'primary' | 'danger' | 'outline'
}) {
  return <button type="button" className={`settings-button ${tone ? `is-${tone}` : ''} ${className ?? ''}`} {...props} />
}

/** Buttons of the open section, shown beside the window's title. */
export function SettingsActions({ children }: { children: ReactNode }) {
  const slot = useContext(SettingsActionsSlot)
  return slot ? createPortal(children, slot) : null
}

/** A part that folds away, with the number of things in it. */
export function SettingsFold({ title, count, defaultOpen, children }: {
  title: string
  count: number
  defaultOpen?: boolean
  children: ReactNode
}) {
  return (
    <details className="settings-fold" open={defaultOpen}>
      <summary>
        <ChevronRight size={15} aria-hidden="true" />
        {title} <span className="settings-number">{count}</span>
      </summary>
      <div className="settings-fold__content">{children}</div>
    </details>
  )
}

/** A person's photo or first letter; decorative, because the name stands beside it. */
export function SettingsPhoto({ name, url, size = 34 }: { name: string; url?: string | null; size?: number }) {
  return (
    <span className="settings-photo" style={{ '--settings-photo-size': `${size}px` } as React.CSSProperties} aria-hidden="true">
      {url ? <AvatarImage url={url} /> : name.charAt(0).toUpperCase()}
    </span>
  )
}

export function SettingsError({ children }: { children: ReactNode }) {
  return children ? <p className="settings-error" role="alert">{children}</p> : null
}
