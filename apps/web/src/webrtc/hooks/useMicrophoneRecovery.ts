import { useCallback, useEffect, useRef } from 'react'
import { t } from '../../i18n'
import { shouldShowPushNotification, showPushNotification } from '../../pushNotifications'
import { useToastStore } from '../../stores/toast'
import { getStoredVoiceInputDeviceId, isTrackFromAnotherDevice } from '../../voiceDevices'

/** Unplugging a headset fires several device changes in a row. */
export const DEVICE_CHANGE_SETTLE_MS = 350
/** A headset that is just plugged in can refuse the first capture. */
export const RECOVERY_RETRY_DELAYS_MS = [1000, 3000]

type Options = {
  joinedChannelId: string | null
  /** False where a capture has to wait, as on a phone in the background. */
  canCapture: () => boolean
  isInCall: () => boolean
  getMicrophone: () => MediaStreamTrack | null
  /** Captures the microphone again and puts it in the call; false when that failed. */
  recapture: () => Promise<boolean>
}

async function isPreferredMicrophoneConnected(preferredDeviceId: string): Promise<boolean | null> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices()
    return devices.some((device) => device.kind === 'audioinput' && device.deviceId === preferredDeviceId)
  } catch {
    return null
  }
}

function reportLostMicrophone(): void {
  const title = t('Your microphone stopped working')
  const message = t('Others in the call cannot hear you. Check your microphone or choose another one in Settings.')
  useToastStore.getState().pushToast({ level: 'error', title, message }, 15_000)
  if (shouldShowPushNotification(undefined)) {
    showPushNotification({ title, body: message, tag: 'voice-microphone' })
  }
}

/**
 * Keeps the call on the chosen microphone: on the system default while the chosen one is
 * unplugged, and back on it as soon as it returns.
 */
export function useMicrophoneRecovery({ joinedChannelId, canCapture, isInCall, getMicrophone, recapture }: Options) {
  const inFlightRef = useRef(false)
  const deviceChangedRef = useRef(false)
  const reportedMissingRef = useRef('')
  const mountedRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const reportMissingDevice = useCallback(() => {
    const preferredDeviceId = getStoredVoiceInputDeviceId()
    if (!isTrackFromAnotherDevice(getMicrophone(), preferredDeviceId)) {
      reportedMissingRef.current = ''
      return
    }
    if (reportedMissingRef.current === preferredDeviceId) return
    reportedMissingRef.current = preferredDeviceId
    useToastStore.getState().pushToast({
      level: 'info',
      title: t('Your chosen microphone is not connected'),
      message: t('The default microphone is used until you connect it again.'),
    }, 8000)
  }, [getMicrophone])

  useEffect(() => {
    if (joinedChannelId) reportMissingDevice()
  }, [joinedChannelId, reportMissingDevice])

  const recover = useCallback(async () => {
    if (inFlightRef.current) return
    const canStart = () => mountedRef.current && isInCall() && canCapture()
    if (!canStart()) return
    inFlightRef.current = true
    try {
      for (let attempt = 0; ; attempt++) {
        deviceChangedRef.current = false
        const recovered = await recapture()
        if (!canStart()) return
        if (recovered) {
          // The devices may have changed again during the capture.
          if (deviceChangedRef.current && attempt < RECOVERY_RETRY_DELAYS_MS.length) {
            const preferredDeviceId = getStoredVoiceInputDeviceId()
            const outdated = getMicrophone()?.readyState === 'ended'
              || (isTrackFromAnotherDevice(getMicrophone(), preferredDeviceId)
                && await isPreferredMicrophoneConnected(preferredDeviceId))
            if (outdated && canStart()) continue
          }
          reportMissingDevice()
          return
        }
        if (attempt >= RECOVERY_RETRY_DELAYS_MS.length) {
          if (getMicrophone()?.readyState !== 'live') reportLostMicrophone()
          return
        }
        await new Promise((resolve) => window.setTimeout(resolve, RECOVERY_RETRY_DELAYS_MS[attempt]))
        if (!canStart()) return
      }
    } finally {
      inFlightRef.current = false
    }
  }, [canCapture, getMicrophone, isInCall, recapture, reportMissingDevice])

  useEffect(() => {
    const mediaDevices = navigator.mediaDevices
    if (!mediaDevices?.addEventListener) return
    let timer: number | null = null

    const followDevices = async () => {
      const preferredDeviceId = getStoredVoiceInputDeviceId()
      if (preferredDeviceId && await isPreferredMicrophoneConnected(preferredDeviceId)) {
        const microphone = getMicrophone()
        if (microphone?.readyState === 'live' && !isTrackFromAnotherDevice(microphone, preferredDeviceId)) return
      }
      // Without the chosen microphone the call follows the system default, which may have changed too.
      await recover()
    }
    const onDeviceChange = () => {
      deviceChangedRef.current = true
      if (!isInCall()) return
      if (timer !== null) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        timer = null
        void followDevices()
      }, DEVICE_CHANGE_SETTLE_MS)
    }

    mediaDevices.addEventListener('devicechange', onDeviceChange)
    return () => {
      mediaDevices.removeEventListener('devicechange', onDeviceChange)
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [getMicrophone, isInCall, recover])

  return recover
}
