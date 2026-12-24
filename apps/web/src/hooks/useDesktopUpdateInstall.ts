import { t } from '../i18n'
import { useCallback } from 'react'
import { useDesktopUpdateStore } from '../stores/desktopUpdate'
import { useToastStore } from '../stores/toast'
import { downloadAndInstallUpdate, updateProgressLabel } from '../updater'

/** Installs the desktop update and reports how far it got. */
export function useDesktopUpdateInstall() {
  const pushToast = useToastStore((s) => s.pushToast)
  const installing = useDesktopUpdateStore((s) => s.installing)
  const progress = useDesktopUpdateStore((s) => s.progress)

  const install = useCallback(async () => {
    const ok = await downloadAndInstallUpdate()
    pushToast(ok ? {
      level: 'info',
      title: t('Installing update'),
      message: t('Voxpery will restart after the update is applied.'),
    } : {
      level: 'error',
      title: t('Update failed'),
      message: t('Could not download or install the desktop update. Try again later.'),
    })
  }, [pushToast])

  return { installing, statusLabel: updateProgressLabel(progress), install }
}
