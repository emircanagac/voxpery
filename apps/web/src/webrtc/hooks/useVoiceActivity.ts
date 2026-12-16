import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppStore } from '../../stores/app'
import {
    GLOBAL_PUSH_TO_TALK_EVENT,
    pushToTalkShortcutFromKey,
    pushToTalkShortcutFromMouseButton,
    type GlobalPushToTalkState,
} from '../../globalPushToTalk'
import { getThresholdsFromStorage } from '../sensitivityThreshold'
import {
    getStoredVoiceInputProfile,
    getStoredVoiceMode,
    shouldUseAggressiveVoiceIsolation,
} from '../voiceInputProfile'
import type { VoiceActivitySettings } from '../voiceProcessing'
import { createVoiceActivityNode, loadVoiceProcessingWorklet, type VoiceActivityNode } from '../voiceProcessingWorklet'
import { isVoiceDiagnosticsEnabled, linearToDbDiagnostic, updateVoiceDiagnostics } from '../voiceDiagnostics'

const PTT_KEY_KEY = 'voxpery-settings-ptt-key'
const SETTINGS_CHANGED_EVENT = 'voxpery-voice-settings-changed'
const NOISE_SUPPRESSION_KEY = 'voxpery-settings-noise-suppression'

export type VoiceMode = 'voice_activity' | 'push_to_talk'

function readVoiceActivitySettings(): VoiceActivitySettings {
    const { onThr, offThr } = getThresholdsFromStorage()
    const noiseSuppressionEnabled = localStorage.getItem(NOISE_SUPPRESSION_KEY) !== '0'
    const profile = getStoredVoiceInputProfile()
    return {
        onThr,
        offThr,
        noiseSuppressionEnabled,
        aggressiveIsolation: shouldUseAggressiveVoiceIsolation(profile, noiseSuppressionEnabled),
    }
}

export function useVoiceActivity(options: {
    userId: string | null
    joinedChannelId: string | null
    localStream: MediaStream | null
    getAudioContext: () => AudioContext | null
    setLocalMicMuted: (muted: boolean) => Promise<void>
}) {
    const { userId, joinedChannelId, localStream, getAudioContext, setLocalMicMuted } = options
    const [voiceMode, setVoiceMode] = useState<VoiceMode>(() => getStoredVoiceMode())

    const pttPressedRef = useRef(false)
    const voiceActivitySpeakingRef = useRef(false)
    const monitorGenerationRef = useRef(0)
    const monitorSourceRef = useRef<MediaStreamAudioSourceNode | null>(null)
    const monitorNodeRef = useRef<VoiceActivityNode | null>(null)
    const monitorSettingsRef = useRef<VoiceActivitySettings | null>(null)

    const getVoiceModeSettings = useCallback((): { mode: VoiceMode; key: string } => {
        const mode = getStoredVoiceMode()
        const keyRaw = localStorage.getItem(PTT_KEY_KEY)
        const key = pushToTalkShortcutFromKey(keyRaw) ?? 'V'
        return { mode, key }
    }, [])

    const applyPushToTalkGate = useCallback(() => {
        if (!userId) return
        const { mode } = getVoiceModeSettings()
        const control = useAppStore.getState().voiceControls[userId]
        const manualMuted = !!control?.muted
        const deafened = !!control?.deafened
        const shouldEnable = mode === 'push_to_talk'
            ? (pttPressedRef.current && !manualMuted && !deafened)
            : (!manualMuted && !deafened)
        void setLocalMicMuted(!shouldEnable)
    }, [getVoiceModeSettings, setLocalMicMuted, userId])

    const gateOpenRef = useRef(true)

    const cleanupMonitorNodes = useCallback(() => {
        try {
            monitorSourceRef.current?.disconnect()
        } catch {
            // ignore
        }
        monitorNodeRef.current?.destroy()
        monitorSourceRef.current = null
        monitorNodeRef.current = null
        monitorSettingsRef.current = null
    }, [])

    const resetVoiceActivityGate = useCallback(() => {
        gateOpenRef.current = true
        voiceActivitySpeakingRef.current = false
    }, [])

    const applyVoiceActivityGate = useCallback((speaking: boolean, options?: { updateSpeakingRef?: boolean }) => {
        if (options?.updateSpeakingRef !== false) {
            voiceActivitySpeakingRef.current = speaking
        }
        // Keep the published microphone sender stable. LiveKit's Opus DTX and
        // the existing suppression pipeline already handle quiet periods;
        // swapping sender tracks at every VAD edge can interrupt multi-party
        // audio sessions and remote media playback on some platforms.
        gateOpenRef.current = true
    }, [])

    // Speech is detected on the audio thread (voice-processing-worklet.ts), which keeps running
    // while the page is hidden or minimized; only speaking changes reach this thread.
    const startLocalSpeakingMonitor = useCallback((streamOverride?: MediaStream | null) => {
        const stream = streamOverride ?? localStream
        if (!stream) return
        const ctx = getAudioContext()
        if (!ctx) return

        const generation = ++monitorGenerationRef.current
        cleanupMonitorNodes()
        resetVoiceActivityGate()
        useAppStore.getState().setVoiceSpeaking(useAppStore.getState().voiceSpeakingUserIds, false)
        // Keep sender track open at start to avoid "audio for 1s then silence" regressions
        // when RMS thresholds are too strict or context sampling starts late.
        applyVoiceActivityGate(true)

        void loadVoiceProcessingWorklet(ctx).then(() => {
            if (monitorGenerationRef.current !== generation || ctx.state === 'closed') return
            const settings = readVoiceActivitySettings()
            const detector = createVoiceActivityNode(ctx, { settings, diagnostics: isVoiceDiagnosticsEnabled() })
            let source: MediaStreamAudioSourceNode
            try {
                source = ctx.createMediaStreamSource(stream)
            } catch {
                detector.destroy()
                return
            }
            source.connect(detector.node)
            monitorSourceRef.current = source
            monitorNodeRef.current = detector
            monitorSettingsRef.current = settings
            detector.onReport((report) => {
                if (monitorNodeRef.current !== detector) return
                if (report.type === 'speaking') {
                    applyVoiceActivityGate(report.speaking)
                    useAppStore.getState().setVoiceSpeaking(
                        useAppStore.getState().voiceSpeakingUserIds,
                        report.speaking,
                    )
                    return
                }
                const { onThr, offThr } = monitorSettingsRef.current ?? settings
                updateVoiceDiagnostics({
                    voiceActivity: {
                        mode: getVoiceModeSettings().mode,
                        gateOpen: gateOpenRef.current,
                        speaking: report.speaking,
                        rmsDb: linearToDbDiagnostic(report.rms),
                        smoothedRmsDb: linearToDbDiagnostic(report.smoothedRms),
                        onThresholdDb: linearToDbDiagnostic(onThr),
                        offThresholdDb: linearToDbDiagnostic(offThr),
                        openFrames: report.openFrames,
                        belowFrames: report.belowFrames,
                    },
                })
            })
        }).catch(() => {
            // Without the worklet the speaking indicator stays off; the microphone is unaffected.
        })
    }, [applyVoiceActivityGate, cleanupMonitorNodes, getAudioContext, getVoiceModeSettings, localStream, resetVoiceActivityGate])

    const syncVoiceActivitySettings = useCallback(() => {
        const detector = monitorNodeRef.current
        if (!detector) return
        const settings = readVoiceActivitySettings()
        monitorSettingsRef.current = settings
        detector.update({ settings, diagnostics: isVoiceDiagnosticsEnabled() })
    }, [])

    useEffect(() => {
        if (!joinedChannelId) return
        const onKeyDown = (e: KeyboardEvent) => {
            const { mode, key } = getVoiceModeSettings()
            if (mode !== 'push_to_talk') return
            const pressed = pushToTalkShortcutFromKey(e.key)
            const target = pushToTalkShortcutFromKey(key)
            if (pressed !== target) return
            pttPressedRef.current = true
            applyPushToTalkGate()
        }
        const onKeyUp = (e: KeyboardEvent) => {
            const { mode, key } = getVoiceModeSettings()
            if (mode !== 'push_to_talk') return
            const pressed = pushToTalkShortcutFromKey(e.key)
            const target = pushToTalkShortcutFromKey(key)
            if (pressed !== target) return
            pttPressedRef.current = false
            applyPushToTalkGate()
        }
        const onMouseButton = (e: MouseEvent) => {
            const { mode, key } = getVoiceModeSettings()
            if (mode !== 'push_to_talk') return
            const pressed = pushToTalkShortcutFromMouseButton(e.button)
            if (!pressed || pressed !== pushToTalkShortcutFromKey(key)) return
            // A side button would otherwise also go back or forward in the page history.
            e.preventDefault()
            if (e.type === 'auxclick') return
            pttPressedRef.current = e.type === 'mousedown'
            applyPushToTalkGate()
        }
        const onGlobalPushToTalk = (event: Event) => {
            const { mode } = getVoiceModeSettings()
            if (mode !== 'push_to_talk') return
            const state = (event as CustomEvent<GlobalPushToTalkState>).detail
            if (state !== 'Pressed' && state !== 'Released') return
            pttPressedRef.current = state === 'Pressed'
            applyPushToTalkGate()
        }
        const onWindowBlur = () => {
            const { mode } = getVoiceModeSettings()
            if (mode !== 'push_to_talk' || !pttPressedRef.current) return
            pttPressedRef.current = false
            applyPushToTalkGate()
        }
        const onSettingsChanged = () => {
            syncVoiceActivitySettings()
            const nextMode = getStoredVoiceMode()
            setVoiceMode(nextMode)
            pttPressedRef.current = false
            if (nextMode === 'push_to_talk') {
                applyVoiceActivityGate(true)
            } else {
                applyVoiceActivityGate(voiceActivitySpeakingRef.current)
            }
            applyPushToTalkGate()
        }

        window.addEventListener('keydown', onKeyDown)
        window.addEventListener('keyup', onKeyUp)
        window.addEventListener('mousedown', onMouseButton)
        window.addEventListener('mouseup', onMouseButton)
        window.addEventListener('auxclick', onMouseButton)
        window.addEventListener('blur', onWindowBlur)
        window.addEventListener(GLOBAL_PUSH_TO_TALK_EVENT, onGlobalPushToTalk)
        window.addEventListener(SETTINGS_CHANGED_EVENT, onSettingsChanged as EventListener)
        return () => {
            if (pttPressedRef.current) {
                pttPressedRef.current = false
                applyPushToTalkGate()
            }
            window.removeEventListener('keydown', onKeyDown)
            window.removeEventListener('keyup', onKeyUp)
            window.removeEventListener('mousedown', onMouseButton)
            window.removeEventListener('mouseup', onMouseButton)
            window.removeEventListener('auxclick', onMouseButton)
            window.removeEventListener('blur', onWindowBlur)
            window.removeEventListener(GLOBAL_PUSH_TO_TALK_EVENT, onGlobalPushToTalk)
            window.removeEventListener(SETTINGS_CHANGED_EVENT, onSettingsChanged as EventListener)
        }
    }, [applyPushToTalkGate, applyVoiceActivityGate, getVoiceModeSettings, joinedChannelId, syncVoiceActivitySettings])

    const stopLocalSpeakingMonitor = useCallback(() => {
        monitorGenerationRef.current += 1
        cleanupMonitorNodes()
        resetVoiceActivityGate()
        useAppStore.getState().setVoiceSpeaking([], false)
    }, [cleanupMonitorNodes, resetVoiceActivityGate])

    useEffect(() => {
        return () => {
            stopLocalSpeakingMonitor()
        }
    }, [stopLocalSpeakingMonitor])

    return {
        voiceMode,
        getVoiceModeSettings,
        startLocalSpeakingMonitor,
        stopLocalSpeakingMonitor
    }
}
