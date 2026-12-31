import { KeyRound } from 'lucide-react'
import { t } from '../../i18n'
import SignedInDevices from '../SignedInDevices'
import type { UserSettingsWindowProps } from '../UserSettingsWindow'
import { SettingsBox, SettingsButton, SettingsRow } from './SettingsParts'
import TwoStepRows from './TwoStepRows'

/** How the account signs in, and where it is signed in. */
export default function SecuritySection({ isGoogleOnlyAccount, openPasswordModal, token }: UserSettingsWindowProps) {
  return <>
    <SettingsBox title={t('Sign-in')}>
      <SettingsRow
        icon={<KeyRound size={18} />}
        title={t('Password')}
        description={isGoogleOnlyAccount
          ? t('Add a local password to sign in with email and password.')
          : t('Used to sign in with your email or username.')}
      >
        <SettingsButton onClick={() => void openPasswordModal()}>
          {isGoogleOnlyAccount ? t('Set password') : t('Change')}
        </SettingsButton>
      </SettingsRow>
      <TwoStepRows needsPassword={!isGoogleOnlyAccount} token={token} />
    </SettingsBox>
    <SignedInDevices token={token} />
  </>
}
