import { useState, type ReactNode } from 'react'
import { AudioLines, ChevronDown, Ear, Headphones, HeadphoneOff, Keyboard, Mic, Play, Waves } from 'lucide-react'
import { openDesktopMediaPermissionSettings } from '../../desktopMediaPermissions'
import { formatVoiceShortcut, type VoiceToggle } from '../../voiceShortcuts'
import { formatPushToTalkKey } from '../../globalPushToTalk'
import { t } from '../../i18n'
import { isTauri } from '../../secureStorage'
import { playSpeakerTestSound } from '../../speakerTest'
import { ECHO_CANCELLATION_KEY, isStoredEchoCancellationEnabled } from '../../voiceDevices'
import { SPEAKING_PRESET_KEY, thresholdByPreset, type SpeakingPreset } from '../../webrtc/sensitivityThreshold'
import { isTouchDevice, VOICE_MODE_KEY } from '../../webrtc/voiceInputProfile'
import type { UserSettingsWindowProps } from '../UserSettingsWindow'
import {
  INPUT_VOL_KEY,
  NOISE_SUPPRESSION_KEY,
  OUTPUT_VOL_KEY,
  SETTINGS_CHANGED_EVENT,
  SPEAKING_THRESHOLD_KEY,
  type VoiceDeviceMenu,
} from '../userSettingsShared'
import { SettingsBox, SettingsButton, SettingsCards, SettingsRow, SettingsSegmented, SettingsSlider, SettingsSwitch } from './SettingsParts'
import { useMicTest } from './useMicTest'

const METER_BARS = 24

function store(key: string, value: string) {
  localStorage.setItem(key, value)
  window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT))
}

export default function VoiceSection(props: UserSettingsWindowProps) {
  const {
    microphoneAccessAllowed, microphoneRecoveryMessage, showDesktopMicrophoneRecovery, microphoneAccessButtonLabel,
    voiceDevicesLoading, voiceDevicesUnlocking, voiceDevicesNeedAccess, refreshVoiceDevices,
    currentInputDevice, currentOutputDevice, canSelectOutputDevice, openDeviceMenu, toggleDeviceMenu,
    inputVolume, setInputVolume, outputVolume, setOutputVolume,
    speakingThreshold, setSpeakingThreshold, speakingPreset, setSpeakingPreset, markVoiceProfileCustom,
    noiseSuppressionEnabled, setNoiseSuppressionEnabled, voiceMode, setVoiceMode,
    pttKey, pttShortcutError, setPttShortcutError, capturingPtt, setCapturingPtt,
    voiceShortcuts, pushToast,
  } = props
  const [echoCancellationEnabled, setEchoCancellationEnabled] = useState(isStoredEchoCancellationEnabled)
  const [speakerTest, setSpeakerTest] = useState<'idle' | 'playing' | 'failed'>('idle')
  const hasKeys = !isTouchDevice()
  const mic = useMicTest(speakingThreshold, speakingPreset)
  const devicesLocked = voiceDevicesLoading || voiceDevicesUnlocking || voiceDevicesNeedAccess
  const keysReach = isTauri()
    ? t('Also works in other apps while you are in a voice channel.')
    : t('Works while this Voxpery tab is focused.')

  const deviceButton = (kind: VoiceDeviceMenu, label: string, device: { label: string; fullLabel: string }, disabled: boolean) => (
    <button
      type="button"
      className="settings-select"
      aria-label={`${label}: ${device.label}`}
      aria-haspopup="listbox"
      aria-expanded={openDeviceMenu === kind}
      aria-controls="settings-voice-device-menu"
      title={device.fullLabel}
      disabled={disabled}
      onClick={(event) => toggleDeviceMenu(kind, event)}
    >
      <span>{device.label}</span>
      <ChevronDown size={16} aria-hidden="true" />
    </button>
  )

  const volume = (label: string, value: number, change: (value: number) => void, storageKey: string) => (
    <div className="settings-field">
      <div className="settings-field__head">
        <span>{t('Volume')}</span>
        <span>{value}%</span>
      </div>
      <SettingsSlider
        value={value}
        min={1}
        label={label}
        onChange={(next) => {
          change(next)
          store(storageKey, String(next))
        }}
      />
    </div>
  )

  const choosePreset = (preset: SpeakingPreset) => {
    setSpeakingPreset(preset)
    localStorage.setItem(SPEAKING_PRESET_KEY, preset)
    markVoiceProfileCustom()
    if (preset !== 'custom') {
      const threshold = thresholdByPreset(preset)
      setSpeakingThreshold(threshold)
      localStorage.setItem(SPEAKING_THRESHOLD_KEY, String(threshold))
    }
    window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT))
  }

  const testSpeaker = async () => {
    setSpeakerTest('playing')
    try {
      await playSpeakerTestSound(outputVolume)
      setSpeakerTest('idle')
    } catch {
      setSpeakerTest('failed')
    }
  }

  const keyNote = (error: string | null, extra?: ReactNode) => (error || extra) && (
    <>
      {error && <div className="pw-hint pw-hint-warn" role="alert">{t(error)}</div>}
      {extra}
    </>
  )

  const shortcutButtons = (toggle: VoiceToggle) => {
    const assigned = voiceShortcuts.assigned[toggle]
    const capturing = voiceShortcuts.capturing === toggle
    return <>
      <SettingsButton
        className={capturing ? 'is-active' : ''}
        onClick={() => voiceShortcuts.capture(capturing ? null : toggle)}
      >
        {capturing ? t('Press keys…') : assigned ? t('Rebind') : t('Set shortcut')}
      </SettingsButton>
      {assigned && (
        <SettingsButton tone="outline" onClick={() => voiceShortcuts.save(toggle, null)}>{t('Clear')}</SettingsButton>
      )}
    </>
  }
  const shortcutState = (toggle: VoiceToggle) => voiceShortcuts.capturing === toggle
    ? t('Press a key. Press Escape to cancel.')
    : `${formatVoiceShortcut(voiceShortcuts.assigned[toggle])}. ${keysReach}`
  const { desktopStatus } = voiceShortcuts

  return <>
    {!microphoneAccessAllowed && (
      <div className="settings-banner">
        <span>{microphoneRecoveryMessage}</span>
        {showDesktopMicrophoneRecovery && (
          <SettingsButton
            onClick={async () => {
              if (await openDesktopMediaPermissionSettings('microphone')) return
              pushToast({ level: 'info', title: t('Open privacy settings'), message: microphoneRecoveryMessage })
            }}
          >
            {t('Open settings')}
          </SettingsButton>
        )}
        <SettingsButton tone="primary" disabled={voiceDevicesUnlocking} onClick={() => void refreshVoiceDevices(true)}>
          {voiceDevicesUnlocking ? t('Allowing…') : microphoneAccessButtonLabel}
        </SettingsButton>
      </div>
    )}

    <div className="settings-columns">
      <SettingsBox title={t('Microphone')} icon={<Mic size={16} aria-hidden="true" />}>
        {deviceButton('input', t('Microphone'), currentInputDevice, devicesLocked)}
        {volume(t('Input volume'), inputVolume, setInputVolume, INPUT_VOL_KEY)}
        <div className="settings-test">
          <div
            className={`settings-meter ${mic.heard ? 'is-heard' : ''}`}
            role="meter"
            aria-label={t('Microphone input level')}
            aria-valuemin={-100}
            aria-valuemax={0}
            aria-valuenow={Math.round(mic.level)}
            aria-valuetext={mic.active ? t('{{round}} dB', { round: Math.round(mic.level) }) : t('Microphone test is off')}
          >
            {Array.from({ length: METER_BARS }, (_, index) => (
              <span key={index} className={mic.active && index < ((mic.level + 100) / 100) * METER_BARS ? 'is-on' : undefined} />
            ))}
          </div>
          <SettingsButton
            tone={mic.on ? undefined : 'primary'}
            disabled={mic.state === 'requesting' || mic.state === 'unavailable'}
            onClick={mic.toggle}
          >
            {mic.on ? t('Stop test') : mic.state === 'denied' ? t('Retry mic access') : t('Test microphone')}
          </SettingsButton>
        </div>
      </SettingsBox>
      <SettingsBox title={t('Speaker')} icon={<Headphones size={16} aria-hidden="true" />}>
        {deviceButton('output', t('Speaker'), currentOutputDevice, devicesLocked || !canSelectOutputDevice)}
        {volume(t('Output volume'), outputVolume, setOutputVolume, OUTPUT_VOL_KEY)}
        <div className="settings-test">
          <span role="status">{speakerTest === 'failed' ? t('The sound could not be played.') : t('Play a short sound to check it.')}</span>
          <SettingsButton disabled={speakerTest === 'playing'} onClick={() => void testSpeaker()}>
            <Play size={15} aria-hidden="true" />
            {t('Play test sound')}
          </SettingsButton>
        </div>
      </SettingsBox>
    </div>

    <SettingsBox title={t('When your microphone turns on')}>
      {hasKeys && <SettingsCards
        label={t('When your microphone turns on')}
        value={voiceMode}
        options={[
          { value: 'voice_activity', label: t('Voice Activity'), description: t('Turns on when you speak.'), icon: <AudioLines size={20} aria-hidden="true" /> },
          { value: 'push_to_talk', label: t('Push to Talk'), description: t('Only while you hold a key.'), icon: <Keyboard size={20} aria-hidden="true" /> },
        ]}
        onChange={(mode) => {
          setVoiceMode(mode)
          localStorage.setItem(VOICE_MODE_KEY, mode)
          markVoiceProfileCustom()
          window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT))
        }}
      />}
      {voiceMode === 'push_to_talk' && (
        <SettingsRow
          title={t('Push-to-talk key')}
          description={<>{t('Current key:')}{' '}{formatPushToTalkKey(pttKey)}. {keysReach}{keyNote(pttShortcutError)}</>}
        >
          <SettingsButton
            className={capturingPtt ? 'is-active' : ''}
            onClick={() => {
              setPttShortcutError(null)
              setCapturingPtt((capturing) => !capturing)
            }}
          >
            {capturingPtt ? t('Press key...') : t('Rebind')}
          </SettingsButton>
        </SettingsRow>
      )}
      <div className="settings-field settings-sensitivity">
        <div className="settings-field__head">
          <span>{t('Sensitivity')}</span>
          <SettingsSegmented
            label={t('Input sensitivity preset')}
            value={speakingPreset}
            options={[
              { value: 'normal', label: t('Balanced') },
              { value: 'noisy', label: t('Noisy room') },
              { value: 'custom', label: t('Custom') },
            ]}
            onChange={choosePreset}
          />
        </div>
        <div className="settings-sensitivity__track">
          <div
            className={`settings-sensitivity__level ${mic.heard ? 'is-heard' : ''}`}
            style={{ width: `${mic.active ? mic.level + 100 : 0}%` }}
            aria-hidden="true"
          />
          <SettingsSlider
            value={speakingThreshold}
            label={t('Sensitivity threshold')}
            valueText={t('{{thresholdDb}} dB', { thresholdDb: speakingThreshold - 100 })}
            title={t('{{thresholdDb}} dB', { thresholdDb: speakingThreshold - 100 })}
            onChange={(next) => {
              setSpeakingThreshold(next)
              setSpeakingPreset('custom')
              localStorage.setItem(SPEAKING_PRESET_KEY, 'custom')
              markVoiceProfileCustom()
              store(SPEAKING_THRESHOLD_KEY, String(next))
            }}
          />
        </div>
        <div className="settings-field__head">
          <span>{t('Picks up quiet sounds')}</span>
          <span>{t('Only loud speech')}</span>
        </div>
      </div>
    </SettingsBox>

    <SettingsBox>
      <SettingsRow
        icon={<Waves size={18} />}
        title={t('Noise suppression')}
        description={t('Removes keyboard, fan and other background noise.')}
      >
        <SettingsSwitch
          checked={noiseSuppressionEnabled}
          label={t('Noise suppression')}
          onChange={(next) => {
            setNoiseSuppressionEnabled(next)
            markVoiceProfileCustom()
            store(NOISE_SUPPRESSION_KEY, next ? '1' : '0')
          }}
        />
      </SettingsRow>
      <SettingsRow
        icon={<Ear size={18} />}
        title={t('Echo cancellation')}
        description={t('Keeps others from hearing themselves through your speakers. With headphones, turn it off if your voice is cut while others talk.')}
      >
        <SettingsSwitch
          checked={echoCancellationEnabled}
          label={t('Echo cancellation')}
          onChange={(next) => {
            setEchoCancellationEnabled(next)
            store(ECHO_CANCELLATION_KEY, next ? '1' : '0')
          }}
        />
      </SettingsRow>
      {hasKeys && <><SettingsRow
        icon={<Keyboard size={18} />}
        title={t('Mute shortcut')}
        description={<>{shortcutState('mute')}{keyNote(voiceShortcuts.error('mute'))}</>}
      >
        {shortcutButtons('mute')}
      </SettingsRow>
      <SettingsRow
        icon={<HeadphoneOff size={18} />}
        title={t('Deafen shortcut')}
        description={<>
          {shortcutState('deafen')}
          <div>{t('Turns your sound and microphone off together; press it again to go back.')}</div>
          {keyNote(voiceShortcuts.error('deafen'), desktopStatus && !desktopStatus.systemWide && (
            <div className="pw-hint">
              {desktopStatus.needsPermission
                ? t('To use these keys in other apps, allow Voxpery under System Settings > Privacy & Security > Input Monitoring, then restart Voxpery.')
                : t('On this system, Voxpery sees these keys only while its window is focused.')}
            </div>
          ))}
        </>}
      >
        {shortcutButtons('deafen')}
      </SettingsRow></>}
    </SettingsBox>
  </>
}
