import { t } from '../i18n'
import { Check, Pipette, RotateCcw } from 'lucide-react'
import MessageTextSizeSetting from './MessageTextSizeSetting'
import LinkPreviewSetting from './LinkPreviewSetting'
import LanguageSetting from './LanguageSetting'
import TopbarEventSetting from './TopbarEventSetting'
import { SettingsBox, SettingsButton, SettingsRow, SettingsSegmented } from './settings/SettingsParts'
import { useState, type CSSProperties } from 'react'
import {
  createCustomThemePalette,
  DEFAULT_THEME,
  formatHexColorDraft,
  getStoredThemePreference,
  getThemeOption,
  normalizeHexColor,
  setThemePreference,
  THEME_OPTIONS,
  type ThemeId,
  type ThemePreference,
} from '../theme'

const BUILT_IN_THEMES = (['voxpery', 'dark', 'light'] as const).map((id) => THEME_OPTIONS.find((option) => option.id === id)!)

const ACCENT_SWATCHES = [
  { label: t('Default blue'), color: '#4f7fd8' },
  { label: t('Emerald'), color: '#2f9b78' },
  { label: t('Rose'), color: '#c9578f' },
  { label: t('Amber'), color: '#d9771c' },
  { label: t('Violet'), color: '#7955c7' },
  { label: t('Coral'), color: '#d65f5f' },
] as const

function getHexColorError(value: string): string {
  const draft = formatHexColorDraft(value)
  if (draft === '#') return t('Enter six hex digits after #.')
  if (/^#[0-9a-f]+$/i.test(draft) && draft.length < 7) return t('Hex colors need six digits.')
  if (/^#[0-9a-f]+$/i.test(draft) && draft.length > 7) return t('Hex colors use exactly six digits.')
  return t('Use only the numbers 0-9 and letters A-F.')
}

/** A small drawing of the app in a theme's own colors. */
function ThemeOption({ label, selected, colors, onSelect }: {
  label: string
  selected: boolean
  colors: { background: string; surface: string; accent: string; text: string }
  onSelect: () => void
}) {
  return (
    <button type="button" className="theme-option" onClick={onSelect} aria-pressed={selected}>
      <span
        className="theme-option__preview"
        style={{
          '--theme-preview-bg': colors.background,
          '--theme-preview-surface': colors.surface,
          '--theme-preview-accent': colors.accent,
          '--theme-preview-text': colors.text,
        } as CSSProperties}
        aria-hidden
      >
        <span /><span /><span /><span />
      </span>
      <span className="theme-option__label">
        {label}
        {selected && <Check size={14} aria-hidden />}
      </span>
    </button>
  )
}

interface HexColorControlProps {
  draft: string
  error: string | null
  fallbackColor: string
  pickerLabel: string
  inputLabel: string
  errorId: string
  onDraftChange: (value: string) => void
  onCommit: (value: string) => void
  onReset?: () => void
  resetDisabled?: boolean
}

function HexColorControl({
  draft,
  error,
  fallbackColor,
  pickerLabel,
  inputLabel,
  errorId,
  onDraftChange,
  onCommit,
  onReset,
  resetDisabled,
}: HexColorControlProps) {
  const limitDraft = (value: string) => formatHexColorDraft(value).slice(0, 7)

  return (
    <div className={`theme-hex-control ${onReset ? 'has-reset' : ''}`}>
      <label className="theme-color-picker" title={pickerLabel}>
        <input
          type="color"
          value={normalizeHexColor(draft) ?? fallbackColor}
          onChange={(event) => onCommit(event.target.value)}
          aria-label={pickerLabel}
        />
      </label>
      <input
        className={`theme-accent-input ${error ? 'is-invalid' : ''}`}
        value={draft}
        maxLength={7}
        onChange={(event) => onDraftChange(limitDraft(event.target.value))}
        onPaste={(event) => {
          event.preventDefault()
          const pasted = limitDraft(event.clipboardData.getData('text'))
          onDraftChange(pasted)
          if (normalizeHexColor(pasted)) onCommit(pasted)
        }}
        onBlur={() => onCommit(draft)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            onCommit(draft)
          }
        }}
        aria-label={inputLabel}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
        spellCheck={false}
        autoCapitalize="none"
      />
      {onReset && (
        <button
          type="button"
          className="theme-accent-reset"
          onClick={onReset}
          disabled={resetDisabled}
          title={t('Use the theme accent')}
          aria-label={t('Reset accent color')}
        >
          <RotateCcw size={14} aria-hidden />
        </button>
      )}
    </div>
  )
}

export default function ThemeSettings() {
  const [preference, setPreference] = useState<ThemePreference>(() => getStoredThemePreference())
  const activeTheme = getThemeOption(preference.theme)
  const [themeColorDraft, setThemeColorDraft] = useState(preference.customThemeColor ?? activeTheme.defaultAccent)
  const [themeColorError, setThemeColorError] = useState<string | null>(null)
  const customThemePalette = createCustomThemePalette(
    normalizeHexColor(themeColorDraft) ?? activeTheme.defaultAccent,
    preference.customThemeMode,
  )
  const automaticAccent = preference.customThemeColor
    ? customThemePalette.accentColor
    : activeTheme.defaultAccent
  const [accentDraft, setAccentDraft] = useState(preference.customAccent ?? automaticAccent)
  const [accentError, setAccentError] = useState<string | null>(null)
  const [accentPickerOpen, setAccentPickerOpen] = useState(false)
  const isDefaultPreference = preference.theme === DEFAULT_THEME
    && !preference.customThemeColor
    && !preference.customAccent

  const savePreference = (next: ThemePreference) => {
    const saved = setThemePreference(next)
    setPreference(saved)
    return saved
  }

  const selectTheme = (theme: ThemeId) => {
    const nextTheme = getThemeOption(theme)
    const saved = savePreference({
      ...preference,
      theme,
      customThemeColor: null,
      customThemeMode: nextTheme.colorScheme,
    })
    setThemeColorError(null)
    setThemeColorDraft(nextTheme.defaultAccent)
    setAccentError(null)
    if (!saved.customAccent) setAccentDraft(nextTheme.defaultAccent)
    return saved
  }

  const selectCustomThemeColor = (color: string) => {
    const normalized = normalizeHexColor(color)
    if (!normalized) {
      setThemeColorError(getHexColorError(color))
      return
    }
    setThemeColorError(null)
    setThemeColorDraft(normalized)
    if (!preference.customAccent) setAccentDraft(createCustomThemePalette(normalized, preference.customThemeMode).accentColor)
    savePreference({
      ...preference,
      customThemeColor: normalized,
      customThemeMode: preference.customThemeMode,
    })
  }

  const selectAccent = (color: string) => {
    const normalized = normalizeHexColor(color)
    if (!normalized) {
      setAccentError(getHexColorError(color))
      return
    }
    setAccentError(null)
    setAccentDraft(normalized)
    savePreference({ ...preference, customAccent: normalized })
  }

  const resetAccent = () => {
    setAccentError(null)
    setAccentDraft(automaticAccent)
    savePreference({ ...preference, customAccent: null })
  }

  const resetDefaults = () => {
    const defaultTheme = getThemeOption(DEFAULT_THEME)
    setThemeColorError(null)
    setAccentError(null)
    setThemeColorDraft(defaultTheme.defaultAccent)
    setAccentDraft(defaultTheme.defaultAccent)
    savePreference({
      theme: DEFAULT_THEME,
      customAccent: null,
      customThemeColor: null,
      customThemeMode: defaultTheme.colorScheme,
    })
  }

  const customAccentIsPreset = ACCENT_SWATCHES.some(({ color }) => color === preference.customAccent)

  return <>
    <SettingsBox
      title={t('Theme')}
      className="theme-settings"
      action={(
        <SettingsButton tone="outline" onClick={resetDefaults} disabled={isDefaultPreference}>
          <RotateCcw size={14} aria-hidden />
          {t('Reset defaults')}
        </SettingsButton>
      )}
    >
      <div className="theme-options" role="group" aria-label={t('Theme')}>
        {BUILT_IN_THEMES.map((option) => (
          <ThemeOption
            key={option.id}
            label={option.id === 'voxpery' ? t('Default') : option.label}
            selected={!preference.customThemeColor && preference.theme === option.id}
            colors={{ background: option.backgroundColor, surface: option.surfaceColor, accent: option.defaultAccent, text: option.textColor }}
            onSelect={() => selectTheme(option.id)}
          />
        ))}
        <ThemeOption
          label={t('Custom')}
          selected={Boolean(preference.customThemeColor)}
          colors={{
            background: customThemePalette.backgroundColor,
            surface: customThemePalette.surfaceColor,
            accent: customThemePalette.accentColor,
            text: customThemePalette.textColor,
          }}
          onSelect={() => selectCustomThemeColor(themeColorDraft)}
        />
      </div>

      {preference.customThemeColor && (
        <SettingsRow
          title={t('Custom theme color')}
          description={t('Every surface takes its tone from this color.')}
          wrapControl
          below={themeColorError && <div className="theme-color-error" id="custom-theme-hex-color-error" role="alert">{t(themeColorError)}</div>}
        >
          <SettingsSegmented
            label={t('Custom theme mode')}
            value={preference.customThemeMode}
            options={[{ value: 'light', label: t('Light') }, { value: 'dark', label: t('Dark') }]}
            onChange={(mode) => {
              savePreference({ ...preference, customThemeMode: mode })
              if (!preference.customAccent) setAccentDraft(createCustomThemePalette(preference.customThemeColor!, mode).accentColor)
            }}
          />
          <HexColorControl
            draft={themeColorDraft}
            error={themeColorError}
            fallbackColor={activeTheme.defaultAccent}
            pickerLabel={t("Choose custom theme color")}
            inputLabel={t("Custom theme hex color")}
            errorId="custom-theme-hex-color-error"
            onDraftChange={(value) => {
              setThemeColorDraft(value)
              setThemeColorError(null)
            }}
            onCommit={selectCustomThemeColor}
          />
        </SettingsRow>
      )}

      <SettingsRow
        title={t('Accent color')}
        description={t('Buttons, links and selections.')}
        wrapControl
        below={accentPickerOpen && (
          <div className="theme-accent-picker" id="theme-accent-picker">
            <HexColorControl
              draft={accentDraft}
              error={accentError}
              fallbackColor={automaticAccent}
              pickerLabel={t("Choose accent color")}
              inputLabel={t("Custom accent hex color")}
              errorId="custom-accent-hex-color-error"
              onDraftChange={(value) => {
                setAccentDraft(value)
                setAccentError(null)
              }}
              onCommit={selectAccent}
              onReset={resetAccent}
              resetDisabled={!preference.customAccent}
            />
            {accentError && <div className="theme-color-error" id="custom-accent-hex-color-error" role="alert">{t(accentError)}</div>}
          </div>
        )}
      >
        <div className="theme-accent-swatches" role="group" aria-label={t('Accent color presets')}>
          {ACCENT_SWATCHES.map(({ label, color }) => (
            <button
              key={color}
              type="button"
              className="theme-accent-swatch"
              style={{ '--accent-swatch-color': color } as CSSProperties}
              onClick={() => selectAccent(color)}
              title={`${label} (${color})`}
              aria-label={t('Use {{label}} accent', { label })}
              aria-pressed={(preference.customAccent ?? automaticAccent) === color}
            />
          ))}
          <button
            type="button"
            className={`theme-accent-swatch is-picker ${preference.customAccent && !customAccentIsPreset ? 'is-custom' : ''}`}
            style={{ '--accent-swatch-color': preference.customAccent ?? automaticAccent } as CSSProperties}
            title={t('Another color')}
            aria-label={t('Another color')}
            aria-expanded={accentPickerOpen}
            aria-controls={accentPickerOpen ? 'theme-accent-picker' : undefined}
            onClick={() => setAccentPickerOpen((open) => !open)}
          >
            <Pipette size={14} aria-hidden />
          </button>
        </div>
      </SettingsRow>
    </SettingsBox>
    <TopbarEventSetting />
    <SettingsBox title={t('Messages')}>
      <MessageTextSizeSetting />
      <LinkPreviewSetting />
    </SettingsBox>
    <LanguageSetting />
  </>
}
