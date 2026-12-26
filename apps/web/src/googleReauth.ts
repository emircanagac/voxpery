import { getDesktopGoogleAuthUrl, getGoogleAuthUrl } from './api'
import { openExternalUrl } from './openExternalUrl'
import { isTauri } from './secureStorage'

/** A fresh Google sign-in that comes back to this page: how an account without a password confirms. */
export async function signInWithGoogleAgain(): Promise<void> {
  const redirectPath = window.location.pathname
  if (isTauri()) await openExternalUrl(await getDesktopGoogleAuthUrl(redirectPath))
  else window.location.assign(getGoogleAuthUrl(redirectPath))
}
