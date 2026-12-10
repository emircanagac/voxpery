import { useCallback, useRef } from 'react'
import {
    applyMicTrackProcessingConstraints,
    getPreferredMicrophoneStream,
    getStoredVoiceInputDeviceId,
} from '../../voiceDevices'
import { reportObservabilityEvent } from '../../observability'
import {
    updateVoiceDiagnostics,
    type ScreenShareCaptureDiagnostics,
} from '../voiceDiagnostics'
import {
    readScreenShareQuality,
    resolveScreenShareProfileForMode,
    screenShareLikelyHardwareEncoded,
    toScreenShareConstraintsForProfile,
    type ScreenShareDegradationPreference,
    type ScreenShareProfile,
} from '../screenShareQuality'

export const SCREEN_SHARE_CAPTURE_READY_EVENT = 'voxpery-screen-share-capture-ready'
const INPUT_VOL_KEY = 'voxpery-settings-input-volume'
const NOISE_SUPPRESSION_KEY = 'voxpery-settings-noise-suppression'
const DEFAULT_INPUT_VOLUME = 80

export type ScreenShareCaptureResult = {
    stream: MediaStream
    diagnostics: ScreenShareCaptureDiagnostics
}

type DisplayAudioConstraints = MediaTrackConstraints & {
    restrictOwnAudio: boolean
    suppressLocalAudioPlayback: boolean
}

type ScreenShareDisplayMediaOptions = DisplayMediaStreamOptions & {
    systemAudio: 'include'
    windowAudio: 'window'
    selfBrowserSurface: 'exclude'
    surfaceSwitching: 'include'
}

export function toScreenShareDisplayMediaOptions(
    video: DisplayMediaStreamOptions['video'],
): ScreenShareDisplayMediaOptions {
    return {
        video,
        systemAudio: 'include',
        // When the picker selects one window, capture only that window's
        // audio instead of the entire system/call output. Browsers without
        // window-audio support safely ignore the preference and generally
        // omit window audio rather than substituting system loopback.
        windowAudio: 'window',
        selfBrowserSurface: 'exclude',
        surfaceSwitching: 'include',
        audio: {
            // Shared game/music audio is not speech: never request voice enhancement.
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            // Do not feed Voxpery's own remote call playback back into the
            // shared-audio track when the browser supports this constraint.
            restrictOwnAudio: true,
            // Keep the active call audible while the native/macOS share picker changes focus.
            suppressLocalAudioPlayback: false,
        } as DisplayAudioConstraints,
    }
}

function finiteSetting(value: number | undefined): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function toScreenShareCaptureDiagnostics(
    profile: ScreenShareProfile,
    videoTrack: MediaStreamTrack,
    audioCaptured: boolean,
    constraintsApplied: boolean,
    audioTrack?: MediaStreamTrack,
): ScreenShareCaptureDiagnostics {
    const settings = videoTrack.getSettings?.() ?? {}
    const audioSettings = audioTrack?.getSettings?.() ?? {}
    const requested = toScreenShareConstraintsForProfile(profile)
    const requestedWidth = requested.width as { ideal?: number } | undefined
    const requestedHeight = requested.height as { ideal?: number } | undefined
    const requestedFrameRate = requested.frameRate as { ideal?: number } | undefined
    return {
        requestedWidth: finiteSetting(requestedWidth?.ideal),
        requestedHeight: finiteSetting(requestedHeight?.ideal),
        requestedFramerate: finiteSetting(requestedFrameRate?.ideal),
        actualWidth: finiteSetting(settings.width),
        actualHeight: finiteSetting(settings.height),
        actualFramerate: finiteSetting(settings.frameRate),
        displaySurface: settings.displaySurface,
        constraintsApplied,
        audioCaptured,
        ...(audioTrack ? {
            audioSampleRate: finiteSetting(audioSettings.sampleRate),
            audioChannelCount: finiteSetting(audioSettings.channelCount),
            audioContentHint: audioTrack.contentHint === 'music' ? 'music' as const : undefined,
            audioProcessing: {
                echoCancellation: audioSettings.echoCancellation,
                noiseSuppression: audioSettings.noiseSuppression,
                autoGainControl: audioSettings.autoGainControl,
                restrictOwnAudio: (audioSettings as MediaTrackSettings & { restrictOwnAudio?: boolean }).restrictOwnAudio,
                suppressLocalAudioPlayback: (audioSettings as MediaTrackSettings & { suppressLocalAudioPlayback?: boolean }).suppressLocalAudioPlayback,
            },
        } : {}),
        videoPublished: false,
        audioPublished: false,
        simulcast: true,
    }
}

export function useLocalMedia() {
    const cachedMicStreamRef = useRef<MediaStream | null>(null)
    const cachedMicDeviceIdRef = useRef<string>('')
    const microphoneCaptureGenerationRef = useRef(0)
    const cachedScreenStreamRef = useRef<MediaStream | null>(null)

    // The quality the sharer chose (Auto by default), read at every use so a change applies at once.
    const resolveScreenShareProfile = useCallback((): ScreenShareProfile => (
        resolveScreenShareProfileForMode(readScreenShareQuality(), screenShareLikelyHardwareEncoded())
    ), [])

    const getScreenShareConstraints = useCallback((): DisplayMediaStreamOptions['video'] => (
        toScreenShareConstraintsForProfile(resolveScreenShareProfile())
    ), [resolveScreenShareProfile])

    /** Applies the current quality to a capture track: on a new share and when the quality changes. */
    const applyScreenShareTrackProfile = useCallback(async (videoTrack: MediaStreamTrack) => {
        const profile = resolveScreenShareProfile()
        if ('contentHint' in videoTrack) {
            try { videoTrack.contentHint = profile.contentHint } catch { /* ignore */ }
        }
        let constraintsApplied = true
        try {
            await videoTrack.applyConstraints(toScreenShareConstraintsForProfile(profile))
        } catch {
            constraintsApplied = false
        }
        return { profile, constraintsApplied }
    }, [resolveScreenShareProfile])

    // Apply browser-level mic constraints.
    // Keep browser noise suppression in sync with user setting as a safe fallback
    // in case RNNoise cannot initialize on a specific client/runtime.
    const applyLocalMicSettings = useCallback(async (audioTrack: MediaStreamTrack | null) => {
        const noiseSuppressionEnabled = localStorage.getItem(NOISE_SUPPRESSION_KEY) !== '0'
        await applyMicTrackProcessingConstraints(audioTrack, noiseSuppressionEnabled)
    }, [])

    const getMicrophoneStream = useCallback(async (forceRefresh = false): Promise<MediaStream> => {
        const preferredDeviceId = getStoredVoiceInputDeviceId()
        if (
            !forceRefresh
            && cachedMicStreamRef.current
            && cachedMicDeviceIdRef.current === preferredDeviceId
            && cachedMicStreamRef.current.getAudioTracks().some((track) => track.readyState === 'live')
        ) {
            return cachedMicStreamRef.current
        }
        cachedMicStreamRef.current?.getTracks().forEach((track) => track.stop())
        cachedMicStreamRef.current = null
        const generation = ++microphoneCaptureGenerationRef.current
        try {
            const stream = await getPreferredMicrophoneStream()
            if (generation !== microphoneCaptureGenerationRef.current) {
                stream.getTracks().forEach((track) => track.stop())
                throw new Error('Microphone request is no longer active')
            }
            cachedMicStreamRef.current = stream
            cachedMicDeviceIdRef.current = getStoredVoiceInputDeviceId()
            reportObservabilityEvent('media_microphone_started')
            return stream
        } catch (err: unknown) {
            if (generation !== microphoneCaptureGenerationRef.current) throw err
            reportObservabilityEvent('media_microphone_failed')
            const name = (err as { name?: string })?.name ?? ''
            if (name === 'NotAllowedError') throw new Error('Microphone permission denied', { cause: err })
            if (name === 'NotFoundError') throw new Error('No microphone device detected', { cause: err })
            if (name === 'NotReadableError') throw new Error('Microphone is in use by another app', { cause: err })
            throw new Error('Unable to access microphone', { cause: err })
        }
    }, [])

    const getCameraStream = useCallback(async (): Promise<MediaStream> => {
        if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error('Camera access is not supported in this browser')
        }

        const attempts: MediaStreamConstraints[] = [
            {
                audio: false,
                video: {
                    facingMode: 'user',
                    width: { ideal: 1280 },
                    height: { ideal: 720 },
                    frameRate: { ideal: 30, max: 30 },
                },
            },
            {
                audio: false,
                video: {
                    width: { ideal: 1280 },
                    height: { ideal: 720 },
                    frameRate: { ideal: 30, max: 30 },
                },
            },
            { audio: false, video: true },
        ]

        let lastErr: unknown = null
        for (const constraints of attempts) {
            try {
                const stream = await navigator.mediaDevices.getUserMedia(constraints)
                if (stream.getVideoTracks().length > 0) {
                    reportObservabilityEvent('media_camera_started')
                    return stream
                }
                stream.getTracks().forEach((t) => t.stop())
                lastErr = new Error('No camera video track available')
            } catch (err) {
                lastErr = err
                const name = (err as { name?: string })?.name ?? ''
                if (name === 'NotAllowedError' || name === 'SecurityError') {
                    break
                }
            }
        }

        const name = (lastErr as { name?: string })?.name ?? ''
        const message = String((lastErr as { message?: unknown })?.message ?? '').toLowerCase()

        reportObservabilityEvent('media_camera_failed')
        if (name === 'NotAllowedError' || name === 'SecurityError') throw new Error('Camera permission denied')
        if (name === 'NotFoundError' || name === 'DevicesNotFoundError') throw new Error('No camera device detected')
        if (name === 'NotReadableError' || message.includes('in use') || message.includes('busy')) {
            throw new Error('Camera is in use by another app')
        }
        if (message.includes('failed to allocate videosource')) {
            throw new Error('Failed to allocate camera video source')
        }
        throw new Error('Unable to access camera')
    }, [])

    const getScreenStream = useCallback(async (): Promise<ScreenShareCaptureResult> => {
        const cached = cachedScreenStreamRef.current
        if (cached) {
            const video = cached.getVideoTracks()[0]
            if (video?.readyState === 'live') {
                const audio = cached.getAudioTracks().find((track) => track.readyState === 'live')
                if (audio && 'contentHint' in audio) {
                    try { audio.contentHint = 'music' } catch { /* ignore */ }
                }
                const profile = resolveScreenShareProfile()
                return {
                    stream: cached,
                    diagnostics: toScreenShareCaptureDiagnostics(
                        profile,
                        video,
                        !!audio,
                        true,
                        audio,
                    ),
                }
            }
            cached.getTracks().forEach((t) => t.stop())
            cachedScreenStreamRef.current = null
        }
        const videoConstraints = getScreenShareConstraints()
        try {
            const stream = await navigator.mediaDevices.getDisplayMedia(
                toScreenShareDisplayMediaOptions(videoConstraints),
            )
            const videoTrack = stream.getVideoTracks()[0]
            if (!videoTrack) {
                stream.getTracks().forEach((track) => track.stop())
                throw new Error('No screen video track was captured')
            }
            const { profile, constraintsApplied } = await applyScreenShareTrackProfile(videoTrack)
            const audioTrack = stream.getAudioTracks().find((track) => track.readyState === 'live')
            if (audioTrack && 'contentHint' in audioTrack) {
                try { audioTrack.contentHint = 'music' } catch { /* ignore */ }
            }
            const diagnostics = toScreenShareCaptureDiagnostics(
                profile,
                videoTrack,
                !!audioTrack,
                constraintsApplied,
                audioTrack,
            )
            cachedScreenStreamRef.current = stream
            window.dispatchEvent(new Event(SCREEN_SHARE_CAPTURE_READY_EVENT))
            reportObservabilityEvent('media_screen_share_started')
            updateVoiceDiagnostics({ screenShare: diagnostics })
            return { stream, diagnostics }
        } catch (error) {
            reportObservabilityEvent('media_screen_share_failed')
            throw error
        }
    }, [applyScreenShareTrackProfile, getScreenShareConstraints, resolveScreenShareProfile])

    /** Returns LiveKit-compatible videoEncoding and content hint for the current quality. */
    const getScreenShareEncoding = useCallback((): {
        maxBitrate: number
        maxFramerate: number
        contentHint: 'detail' | 'motion'
        degradationPreference: ScreenShareDegradationPreference
    } => {
        const profile = resolveScreenShareProfile()
        return {
            maxBitrate: profile.bitrate,
            maxFramerate: profile.framerate,
            contentHint: profile.contentHint,
            degradationPreference: profile.degradationPreference,
        }
    }, [resolveScreenShareProfile])

    const getInputVolumeFactor = useCallback(() => {
        const raw = Math.min(100, Math.max(1, Number(localStorage.getItem(INPUT_VOL_KEY)) || DEFAULT_INPUT_VOLUME))
        return raw / 100
    }, [])

    const cleanupLocalMedia = useCallback(() => {
        microphoneCaptureGenerationRef.current++
        cachedMicStreamRef.current?.getTracks().forEach(t => t.stop())
        cachedMicStreamRef.current = null
        cachedMicDeviceIdRef.current = ''
        cachedScreenStreamRef.current?.getTracks().forEach(t => t.stop())
        cachedScreenStreamRef.current = null
    }, [])

    return {
        getScreenShareConstraints,
        getScreenShareEncoding,
        applyScreenShareTrackProfile,
        applyLocalMicSettings,
        getMicrophoneStream,
        getCameraStream,
        getScreenStream,
        getInputVolumeFactor,
        cleanupLocalMedia
    }
}
