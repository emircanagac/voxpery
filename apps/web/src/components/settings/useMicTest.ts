import { useCallback, useEffect, useRef, useState } from 'react'
import {
    offThresholdFromOn,
    onThresholdFromSlider,
    type SpeakingPreset,
} from '../../webrtc/sensitivityThreshold'
import {
    VOICE_SETTINGS_CHANGED_EVENT,
    applyPreferredAudioOutputDevice,
    buildMicProcessingConstraints,
    getPreferredMicrophoneStream,
} from '../../voiceDevices'
import { evaluateVoiceGateFrame } from '../../webrtc/voiceGate'
import { ANALYSIS_FRAMES_PER_SECOND } from '../../webrtc/voiceProcessing'
import {
    getStoredVoiceInputProfile,
    shouldUseAggressiveVoiceIsolation,
} from '../../webrtc/voiceInputProfile'
import { useAudioEngine } from '../../webrtc/hooks/useAudioEngine'

const SETTINGS_CHANGED_EVENT = VOICE_SETTINGS_CHANGED_EVENT
const NOISE_SUPPRESSION_KEY = 'voxpery-settings-noise-suppression'
const INPUT_VOL_KEY = 'voxpery-settings-input-volume'
const DEFAULT_INPUT_VOLUME = 80
const MIC_TEST_MONITOR_GAIN = 0.82
const MIC_TEST_AUTO_DEAFEN_EVENT = 'voxpery-mic-test-auto-deafen'
const MIC_TEST_GLOW_SUPPRESS_MS = 220
const MIC_TEST_GATE_DISPLAY_MARGIN_DB = 1
const MIC_TEST_PRESET_SWITCH_MUTE_MS = 180

function buildMicTestConstraints(): MediaTrackConstraints {
    return {
        channelCount: 1,
        // Mic test replays your own voice locally; browser AEC/AGC can
        // over-suppress syllables in this self-monitor loop.
        echoCancellation: false,
        autoGainControl: false,
    }
}

function buildMicTestProcessingConstraints(noiseSuppressionEnabled: boolean): MediaTrackConstraints {
    return {
        noiseSuppression: buildMicProcessingConstraints(noiseSuppressionEnabled).noiseSuppression,
        echoCancellation: false,
        autoGainControl: false,
    }
}

async function applyMicTestProcessingConstraints(
    audioTrack: MediaStreamTrack | null,
    noiseSuppressionEnabled: boolean,
): Promise<void> {
    if (!audioTrack || typeof audioTrack.applyConstraints !== 'function') return
    try {
        await audioTrack.applyConstraints(buildMicTestProcessingConstraints(noiseSuppressionEnabled))
    } catch {
        // ignore unsupported constraints
    }
}

function getInputVolumeFactor(): number {
    const raw = Math.min(100, Math.max(1, Number(localStorage.getItem(INPUT_VOL_KEY)) || DEFAULT_INPUT_VOLUME))
    return raw / 100
}

/**
 * Plays the microphone back through the speaker, as others would hear it, while the test is on.
 * Turns the received audio off meanwhile (MIC_TEST_AUTO_DEAFEN_EVENT), so the two do not mix.
 */
export function useMicTest(threshold: number, preset: SpeakingPreset) {
    const [liveDb, setLiveDb] = useState(-100)
    const [micActive, setMicActive] = useState(false)
    const [monitorEnabled, setMonitorEnabled] = useState(false)
    const [monitorState, setMonitorState] = useState<'idle' | 'requesting' | 'active' | 'denied' | 'unavailable'>('idle')
    const [gatePassing, setGatePassing] = useState(false)

    const rafRef = useRef<number | null>(null)
    const contextRef = useRef<AudioContext | null>(null)
    const analyserRef = useRef<AnalyserNode | null>(null)
    const streamRef = useRef<MediaStream | null>(null)
    const processedTrackRef = useRef<MediaStreamTrack | null>(null)
    const gateCancelRef = useRef<(() => void) | null>(null)
    const rawMicTrackRef = useRef<MediaStreamTrack | null>(null)
    const inputGainNodeRef = useRef<GainNode | null>(null)
    const monitorAudioRef = useRef<(HTMLAudioElement & { playsInline?: boolean }) | null>(null)
    const smoothLevelRef = useRef(-100)
    const monitorLevelRef = useRef(0)
    const thresholdRef = useRef(threshold)
    const gateOpenRef = useRef(false)
    const openFramesRef = useRef(0)
    const belowFramesRef = useRef(0)

    const glowSuppressUntilRef = useRef(0)
    const interactionMuteUntilRef = useRef(0)
    const previousPresetRef = useRef<SpeakingPreset>(preset)
    const { buildMicSendTrack, destroyRnnoise, updateMicProcessingSettings } = useAudioEngine()
    useEffect(() => {
        if (typeof window === 'undefined') return
        window.dispatchEvent(new CustomEvent(MIC_TEST_AUTO_DEAFEN_EVENT, { detail: { enabled: monitorEnabled } }))
    }, [monitorEnabled])

    useEffect(() => {
        thresholdRef.current = threshold
    }, [threshold])

    useEffect(() => {
        if (previousPresetRef.current === preset) return
        previousPresetRef.current = preset
        if (!monitorEnabled) return
        const nowTs = typeof performance !== 'undefined' ? performance.now() : Date.now()
        interactionMuteUntilRef.current = nowTs + MIC_TEST_PRESET_SWITCH_MUTE_MS
    }, [monitorEnabled, preset])

    useEffect(() => {
        if (!monitorEnabled) return

        let cancelled = false
        let detachSettingsListener: (() => void) | null = null

        const startMic = async () => {
            setMonitorState('requesting')
            setGatePassing(false)
            setMicActive(false)
            smoothLevelRef.current = -100
            monitorLevelRef.current = 0
            openFramesRef.current = 0
            belowFramesRef.current = 0


            try {
                if (!navigator.mediaDevices?.getUserMedia) {
                    setMonitorState('unavailable')
                    return
                }

                const stream = await getPreferredMicrophoneStream(buildMicTestConstraints())
                if (cancelled) {
                    stream.getTracks().forEach((track) => track.stop())
                    return
                }
                streamRef.current = stream

                const noiseSuppressionEnabled = localStorage.getItem(NOISE_SUPPRESSION_KEY) !== '0'
                const { track: processedTrack, vadStream, cancelGate } = await buildMicSendTrack(
                    stream,
                    getInputVolumeFactor(),
                    false,
                    rawMicTrackRef,
                    inputGainNodeRef,
                    noiseSuppressionEnabled,
                )
                if (cancelled) {
                    cancelGate()
                    processedTrack.stop()
                    stream.getTracks().forEach((track) => track.stop())
                    destroyRnnoise()
                    return
                }
                processedTrackRef.current = processedTrack
                gateCancelRef.current = cancelGate

                const AudioCtor =
                    window.AudioContext
                    || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
                if (!AudioCtor) {
                    cancelGate()
                    gateCancelRef.current = null
                    processedTrack.stop()
                    processedTrackRef.current = null
                    stream.getTracks().forEach((track) => track.stop())
                    streamRef.current = null
                    destroyRnnoise()
                    setMonitorState('unavailable')
                    return
                }

                const ctx = new AudioCtor()
                contextRef.current = ctx
                if (ctx.state === 'suspended') void ctx.resume().catch(() => { })

                const analyser = ctx.createAnalyser()
                analyser.fftSize = 256
                analyser.smoothingTimeConstant = 0
                const vadSource = ctx.createMediaStreamSource(vadStream)
                vadSource.connect(analyser)

                const silentSink = ctx.createGain()
                silentSink.gain.value = 0
                analyser.connect(silentSink)
                silentSink.connect(ctx.destination)
                analyserRef.current = analyser

                const monitorAudio = new Audio() as HTMLAudioElement & { playsInline?: boolean }
                monitorAudio.autoplay = true
                monitorAudio.playsInline = true
                monitorAudio.muted = false
                monitorAudio.volume = 0
                monitorAudio.srcObject = vadStream
                monitorAudioRef.current = monitorAudio
                void applyPreferredAudioOutputDevice(monitorAudio)
                void monitorAudio.play().catch(() => { })

                const onSettingsChanged = () => {
                    const nowEnabled = localStorage.getItem(NOISE_SUPPRESSION_KEY) !== '0'
                    updateMicProcessingSettings(nowEnabled)
                    void applyMicTestProcessingConstraints(rawMicTrackRef.current, nowEnabled)
                    if (monitorAudioRef.current) {
                        void applyPreferredAudioOutputDevice(monitorAudioRef.current)
                    }
                }
                window.addEventListener(SETTINGS_CHANGED_EVENT, onSettingsChanged)
                detachSettingsListener = () => window.removeEventListener(SETTINGS_CHANGED_EVENT, onSettingsChanged)

                gateOpenRef.current = false
                glowSuppressUntilRef.current = (typeof performance !== 'undefined' ? performance.now() : Date.now()) + MIC_TEST_GLOW_SUPPRESS_MS
                setGatePassing(false)
                setMicActive(true)
                setMonitorState('active')

                const timeData = new Float32Array(Math.max(128, analyser.frequencyBinCount, analyser.fftSize))
                const frequencyData = new Float32Array(Math.max(32, analyser.frequencyBinCount))
                const attackAlpha = 0.42
                const releaseAlpha = 0.14
                const monitorOpenAlpha = 0.5
                const monitorCloseAlpha = 0.16

                // The gate counts frames, so a faster display must not speed it up.
                const minTickMs = 1000 / ANALYSIS_FRAMES_PER_SECOND - 2
                let lastTickAt = -Infinity
                const tick = (now: number) => {
                    if (cancelled) return
                    if (now - lastTickAt < minTickMs) {
                        rafRef.current = requestAnimationFrame(tick)
                        return
                    }
                    lastTickAt = now
                    try {
                        if (ctx.state !== 'closed' && ctx.state !== 'suspended') {
                            analyser.getFloatTimeDomainData(timeData)
                            analyser.getFloatFrequencyData(frequencyData)

                            let sum = 0
                            for (let i = 0; i < timeData.length; i++) sum += timeData[i] * timeData[i]
                            const rmsRaw = Math.sqrt(sum / timeData.length)
                            const rms = Number.isFinite(rmsRaw) ? rmsRaw : 0
                            const dbRaw = 20 * Math.log10(Math.max(rms, 1e-6))
                            const db = Math.max(-100, Math.min(0, Math.round(Number.isFinite(dbRaw) ? dbRaw : -100)))

                            const onThr = onThresholdFromSlider(thresholdRef.current)
                            const offThr = offThresholdFromOn(onThr)
                            const nsEnabled = localStorage.getItem(NOISE_SUPPRESSION_KEY) !== '0'
                            const profile = getStoredVoiceInputProfile()
                            const aggressiveIsolation = shouldUseAggressiveVoiceIsolation(profile, nsEnabled)
                            const decision = evaluateVoiceGateFrame({
                                rms,
                                frequencyData,
                                sampleRate: ctx.sampleRate,
                                fftSize: analyser.fftSize,
                                onThr,
                                offThr,
                                noiseSuppressionEnabled: nsEnabled,
                                aggressiveIsolation,
                                speaking: gateOpenRef.current,
                                openFrames: openFramesRef.current,
                                belowFrames: belowFramesRef.current,

                            })

                            openFramesRef.current = decision.openFrames
                            belowFramesRef.current = decision.belowFrames


                            const nowTs = typeof performance !== 'undefined' ? performance.now() : Date.now()
                            const suppressGlow = nowTs < glowSuppressUntilRef.current
                            const suppressInteractionPreview = nowTs < interactionMuteUntilRef.current
                            if (decision.speaking !== gateOpenRef.current) {
                                gateOpenRef.current = decision.speaking
                            }
                            const previousDb = smoothLevelRef.current
                            const levelBlend = db > previousDb ? attackAlpha : releaseAlpha
                            smoothLevelRef.current = levelBlend * db + (1 - levelBlend) * previousDb
                            const smoothedDb = Math.max(
                                -100,
                                Math.min(0, Math.round(Number.isFinite(smoothLevelRef.current) ? smoothLevelRef.current : -100)),
                            )
                            const thresholdDbNow = Math.round(Math.min(0, Math.max(-100, thresholdRef.current - 100)))
                            const gateIsOpen = decision.speaking
                            const previewShouldPass = gateIsOpen && !suppressInteractionPreview
                            const shouldGlow = !suppressGlow && gateIsOpen
                            setGatePassing((prev) => (prev === shouldGlow ? prev : shouldGlow))
                            const displayedDb = gateIsOpen
                                ? Math.max(smoothedDb, Math.min(0, thresholdDbNow + MIC_TEST_GATE_DISPLAY_MARGIN_DB))
                                : smoothedDb
                            setLiveDb(displayedDb)
                            if (monitorAudioRef.current) {
                                const targetMonitorLevel =
                                    suppressInteractionPreview || !previewShouldPass
                                        ? 0
                                        : MIC_TEST_MONITOR_GAIN
                                const previousMonitorLevel = monitorLevelRef.current
                                const monitorAlpha = targetMonitorLevel > previousMonitorLevel
                                    ? monitorOpenAlpha
                                    : monitorCloseAlpha
                                const nextMonitorLevel = previousMonitorLevel
                                    + (targetMonitorLevel - previousMonitorLevel) * monitorAlpha
                                monitorLevelRef.current = nextMonitorLevel
                                monitorAudioRef.current.volume = nextMonitorLevel
                            }
                        }
                    } catch {
                        // ignore
                    }
                    rafRef.current = requestAnimationFrame(tick)
                }

                rafRef.current = requestAnimationFrame(tick)
            } catch {
                gateCancelRef.current?.()
                gateCancelRef.current = null
                try {
                    processedTrackRef.current?.stop()
                } catch {
                    // ignore
                }
                processedTrackRef.current = null
                streamRef.current?.getTracks().forEach((track) => track.stop())
                streamRef.current = null
                destroyRnnoise()
                setMicActive(false)
                setGatePassing(false)
                setMonitorState('denied')
                setMonitorEnabled(false)
            }
        }

        void startMic()

        return () => {
            cancelled = true
            if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
            detachSettingsListener?.()
            gateCancelRef.current?.()
            gateCancelRef.current = null
            try {
                processedTrackRef.current?.stop()
            } catch {
                // ignore
            }
            processedTrackRef.current = null
            rawMicTrackRef.current = null
            inputGainNodeRef.current = null
            try {
                monitorAudioRef.current?.pause()
                if (monitorAudioRef.current) monitorAudioRef.current.srcObject = null
            } catch {
                // ignore
            }
            monitorAudioRef.current = null
            streamRef.current?.getTracks().forEach((track) => track.stop())
            streamRef.current = null
            destroyRnnoise()
            setMicActive(false)
            setGatePassing(false)
            smoothLevelRef.current = -100
            monitorLevelRef.current = 0
            setLiveDb(-100)
            try {
                analyserRef.current?.disconnect()
            } catch {
                // ignore
            }
            try {
                contextRef.current?.close()
            } catch {
                // ignore
            }
            contextRef.current = null
            analyserRef.current = null
        }
    }, [buildMicSendTrack, destroyRnnoise, monitorEnabled, updateMicProcessingSettings])

    useEffect(() => {
        return () => {
            if (typeof window === 'undefined') return
            window.dispatchEvent(new CustomEvent(MIC_TEST_AUTO_DEAFEN_EVENT, { detail: { enabled: false } }))
        }
    }, [])

    const toggle = useCallback(() => {
        setMonitorState('idle')
        setMonitorEnabled((enabled) => !enabled)
    }, [])

    return {
        /** The level of the microphone from -100 (silence) to 0 dB. */
        level: liveDb,
        active: micActive,
        /** The voice is loud enough to be sent. */
        heard: gatePassing,
        on: monitorEnabled,
        state: monitorState,
        toggle,
    }
}
