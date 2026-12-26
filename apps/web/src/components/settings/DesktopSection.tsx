import { MonitorUp, PanelBottomClose, RefreshCw, Server } from 'lucide-react'
import { t } from '../../i18n'
import { openExternalUrl } from '../../openExternalUrl'
import { useDesktopUpdateStore } from '../../stores/desktopUpdate'
import CustomServerPanel from '../CustomServerPanel'
import type { UserSettingsWindowProps } from '../UserSettingsWindow'
import { VOXPERY_RELEASES_URL } from '../userSettingsShared'
import { SettingsBox, SettingsButton, SettingsRow, SettingsSwitch } from './SettingsParts'

export default function DesktopSection({
  desktopAutostartSupported, desktopStartupTargetLabel, desktopAutostartEnabled, toggleDesktopAutostart, desktopAutostartLoading,
  minimizeToTrayOnCloseEnabled, toggleMinimizeToTrayOnClose, minimizeToTrayLoading,
  desktopAppVersion, updateChecked, updateInfo, updatesManagedExternally, refreshUpdateStatus, updateChecking,
  updateInstalling, updateInstallLabel, installDesktopUpdate,
}: UserSettingsWindowProps) {
  const updateReady = useDesktopUpdateStore((state) => !!updateInfo?.available && state.readyVersion === updateInfo.version)
  return <>
    <SettingsBox title={t('This computer')}>
      {desktopAutostartSupported && (
        <SettingsRow
          icon={<MonitorUp size={18} />}
          title={t('Launch on startup')}
          description={t('Open Voxpery automatically when {{system}} starts.', { system: desktopStartupTargetLabel })}
        >
          <SettingsSwitch
            checked={desktopAutostartEnabled}
            label={t('Launch on startup')}
            disabled={desktopAutostartLoading}
            busy={desktopAutostartLoading}
            onChange={() => void toggleDesktopAutostart()}
          />
        </SettingsRow>
      )}
      <SettingsRow
        icon={<PanelBottomClose size={18} />}
        title={t('Keep running in tray on close')}
        description={t('When disabled, closing the window fully exits the app and avoids installer file locks.')}
      >
        <SettingsSwitch
          checked={minimizeToTrayOnCloseEnabled}
          label={t('Keep running in tray on close')}
          disabled={minimizeToTrayLoading}
          busy={minimizeToTrayLoading}
          onChange={() => void toggleMinimizeToTrayOnClose()}
        />
      </SettingsRow>
      <SettingsRow
        icon={<RefreshCw size={18} />}
        title={t('App updates')}
        wrapControl
        description={<>
          {desktopAppVersion ? t('Installed version: {{desktopAppVersion}}. ', { desktopAppVersion }) : ''}
          {updateChecked
            ? updateInfo?.available
              ? updateReady
                ? t('Restart to use Voxpery {{version}}, or it is installed when you quit.', { version: updateInfo.version })
                : t('Voxpery {{version}} is available to install.', { version: updateInfo.version })
              : updatesManagedExternally
                ? updateInfo?.available === false && updateInfo.managedBy === 'pacman'
                  ? t('This package updates with your system, for example with yay -Syu; your account and settings are kept.')
                  : t('This Flatpak updates when you install the newer .flatpak file from the Voxpery releases page; your account and settings are kept.')
                : updateInfo?.error
                  ? t('Could not check for new desktop releases right now.')
                  : t('Your desktop app is on the latest version.')
            : t('Check for new desktop releases and install them without reinstalling.')}
        </>}
      >
        {updatesManagedExternally
          ? <SettingsButton onClick={() => void openExternalUrl(VOXPERY_RELEASES_URL)}>{t('Releases')}</SettingsButton>
          : (
            <SettingsButton onClick={() => void refreshUpdateStatus(true)} disabled={updateChecking || updateInstalling}>
              {updateChecking ? t('Checking…') : t('Check now')}
            </SettingsButton>
          )}
        {updateInfo?.available && (
          <SettingsButton tone="primary" onClick={() => void installDesktopUpdate()} disabled={updateChecking || updateInstalling}>
            {updateInstalling ? updateInstallLabel : updateReady ? t('Restart to update') : t('Install {{version}}', { version: updateInfo.version })}
          </SettingsButton>
        )}
      </SettingsRow>
    </SettingsBox>
    <SettingsBox title={t('Server')}>
      <SettingsRow
        icon={<Server size={18} />}
        title={t('Voxpery server')}
        description={t('Voxpery connects to voxpery.com. You can connect to a self-hosted Voxpery server instead; your account and sign-in there are separate.')}
        below={<CustomServerPanel variant="settings" />}
      />
    </SettingsBox>
  </>
}
