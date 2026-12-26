import type { ReactNode } from 'react'

/** Small buttons with ready answers; the chosen one is marked. They wrap when there are many. */
export default function ChipGroup<T extends string>({ label, value, options, onChange, disabled }: {
  label: string
  value: T | null
  options: readonly { value: T; label: string; icon?: ReactNode }[]
  /** Also called for the chosen one, so that a second press can take the answer back. */
  onChange: (value: T) => void
  disabled?: boolean
}) {
  return (
    <div className="chip-group" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="chip-group__chip"
          aria-pressed={option.value === value}
          disabled={disabled}
          title={option.label}
          onClick={() => onChange(option.value)}
        >
          {option.icon}
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  )
}
