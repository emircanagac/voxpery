import { createContext, useContext, useEffect, useRef } from 'react'

/** The place beside a settings window's title (under the settings on phones) for a section's buttons. */
export const SettingsActionsSlot = createContext<HTMLElement | null>(null)

interface UnsavedChanges {
  report: (dirty: boolean) => void
  leave: (then: () => void) => void
}

/** Asks before something typed in the open section is thrown away. */
export const UnsavedChangesContext = createContext<UnsavedChanges>({ report: () => {}, leave: (then) => then() })

/**
 * Tells the window that leaving this section would lose something. Returns `leave`, which runs an
 * action at once, or after the person agreed to lose it.
 */
export function useUnsavedChanges(dirty: boolean) {
  const { report, leave } = useContext(UnsavedChangesContext)
  useEffect(() => {
    report(dirty)
    return () => report(false)
  }, [dirty, report])
  return leave
}

export interface SettingsPage {
  title: string
  onBack: () => void
}
export const SettingsPageContext = createContext<(page: SettingsPage | null) => void>(() => {})

/**
 * On phones a section can open one of its things on a page of its own, such as a role. While `title`
 * is given, the window shows it above and its back button leaves the page instead of the section.
 */
export function useSettingsPage(title: string | null, onBack: () => void) {
  const setPage = useContext(SettingsPageContext)
  const back = useRef(onBack)
  useEffect(() => { back.current = onBack })
  useEffect(() => {
    if (title === null) return
    setPage({ title, onBack: () => back.current() })
    return () => setPage(null)
  }, [setPage, title])
}
