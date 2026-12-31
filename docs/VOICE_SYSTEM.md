# Voice System

Voxpery uses **LiveKit SFU** for voice, screen sharing, and camera. Audio is processed client-side with layered cleanup, voice activity detection (VAD), and gain control.

## Architecture

```
Microphone -> getUserMedia -> AudioContext pipeline -> LiveKit Room -> SFU -> Remote peers
                                    |
                           High-pass cleanup
                           RNNoise denoiser
                           Speech / transient cleanup
                           Low-level noise taming
                           VAD analyser tap
                           Input gain
                           VAD monitoring (sender stays live)
                           Sensitivity threshold
```

## LiveKit Integration

### Why LiveKit?

- **SFU topology**: Server forwards media without decoding (low latency, high scalability)
- **Adaptive bitrate**: Simulcast layers, dynacast (publishes only consumed layers)
- **Built-in signaling**: No custom WebRTC signaling; LiveKit SDK handles negotiation
- **Track management**: Easy screen share, camera, multiple audio sources

### Connection Flow

Before capture, both the sidebar and call dock check the LiveKit runtime capability. When the microphone cannot be captured (permission denied, no input device, or the device busy in another app), the user still joins as a listener: nothing is captured or published, they hear the room and appear muted, and a "Joined as a listener" notice names the reason. "Turn on microphone" in that notice, or Unmute, captures and publishes the microphone in the same room without rejoining; while it is still unavailable the notice stays with the current reason. Capture is retried only on such an explicit action, never in an automatic permission loop. Browser-denied permission may require site/OS settings; supported native platforms also expose an explicit settings action. A listener moved to another channel by a moderator stays a listener there. Cancel/unmount invalidates outstanding capture and stops late-returning tracks. Failed joins release capture, processing, room listeners, subscription retries, and remote playback state before another attempt. Every join is checked after each asynchronous step: a leave, a newer join, or the voice hook unmounting (logout, leaving the app shell) cancels it silently, disconnects its room and stops its microphone. Resuming the audio context waits at most 3 seconds, because without a recent user gesture some engines leave the request pending; a context that is still suspended fails the join with the existing interruption message. A join whose LiveKit connection times out, cannot reach the server or drops before voice presence is registered, whose token or TURN request gets no answer within 10 seconds, or whose current step (other than the microphone prompt) makes no progress for 20 seconds is retried once without an error; refusals (for example a rejected token) and removals are not retried, and leaving or starting another join cancels the retry. A stopped attempt is ended like a leave and releases its microphone; a microphone pipeline that finishes after its attempt ended destroys itself instead of taking over, and a leave settles a stuck join at once so the next join can start. While a join connects, the voice channel view names the step it is waiting for (microphone, voice access, connection to the voice server, ...) and offers Cancel; after a failed join it offers Try again. During the call, the description of the channel name in the call box says how long the join took. Hovering a voice channel or opening its view sends one `HEAD` request to the LiveKit server learned from an earlier join (at most every 30 seconds), the same warm-up as LiveKit's `prepareConnection`, so a rejoin does not pay for DNS and TLS setup. Unmounting while connected leaves voice, so a signed-out session never keeps the room or microphone open.

Screen-share tiles carry an explicit `screen` media kind and use `object-fit: contain` in normal, focused, floating, and container-fullscreen views. Letterboxing preserves the full source frame; camera cover behavior remains separate. Focus view works like Discord's: a screen share or a camera (local or remote) fills the stage above a one-line strip of 160x90 tiles (120x68 on compact layouts) for every other participant, camera and watched stream. Tiles that do not fit on the line are summed up in a "+N" tile that returns to the grid; selecting a stream in the strip focuses it, and a toggle in its own band below the stream hides the strip so the focused stream uses the whole stage. The strip choice is remembered (`voxpery-focus-strip-visible`), Esc leaves the focus view unless a dialog, a text field or fullscreen owns the key, double-clicking the focused stream toggles fullscreen, and camera tiles of whoever is speaking get the speaking ring. The strip's line break is a zero-height flex line, so its gap is a tile margin rather than `row-gap` (which added a second gap and overflowed the stage by that much; `e2e/voice-focus-view.spec.ts` checks the layout). Stage cells use the largest 16:9 frame that fits the measured stage (the column count that gives the biggest cells, scrolling only below a minimum tile width). Every tile, a screen share included, keeps that 16:9 frame in the grid and in focus view, like Discord, so the stage stays even: a stream of another shape (a 16:10 screen, a narrow window, a screen without its taskbar) fits inside its tile uncropped, with dark bars. From v0.8.0 to v0.9.0 the tile took the stream's own shape, which drew such a share at a different size from its neighbours. Tile frames are drawn as overlays so they never shrink the video box. In the desktop app, element fullscreen also switches the native window to fullscreen (`core:window:allow-set-fullscreen`), because element fullscreen alone only fills the maximized webview and leaves the taskbar gap and window border around the stream. On Windows the runtime itself makes the window fullscreen for element fullscreen but leaves a maximized window maximized, so the webview keeps the work-area height (measured: a 48px band where the taskbar is). A maximized window therefore leaves fullscreen, is restored and enters fullscreen again, and is maximized again when fullscreen ends, even when the runtime already left it (`allow-unmaximize`, `allow-maximize`, `desktopFullscreen.ts`). Chromium regressions use a moving canvas stream and four colored source edges across landscape/portrait ratios. Native fullscreen and real two-user media remain manual release gates; this layout fix does not claim to fix the separately reported shared-audio volume dips.

1. User clicks voice channel
2. Frontend requests LiveKit token: `GET /api/webrtc/livekit-token?channel_id=...`. The request (and the TURN credential request below) starts as soon as the microphone is captured (for a listener, at once) and runs while the microphone pipeline is built.
3. Backend mints JWT with `room`, `identity`, `canPublish`, `canSubscribe` and `canPublishData: false`: Voxpery sends no LiveKit data messages, so neither the token nor the permission updates for server mute and deafen let a participant publish data packets
4. Frontend creates `Room`, connects with token. ICE servers come from LiveKit's join response; the client contacts no third-party STUN server. Only when the server sets `TURN_URLS` (`turn_enabled` in `GET /api/system/features`) does the client fetch `GET /api/webrtc/turn-credentials` and use that TURN server instead.
5. Frontend publishes mic track -> LiveKit forwards to all room participants
6. Frontend subscribes to all remote tracks automatically

### Server-side Voice Revocation

- LiveKit tokens are only minted after the backend verifies `VIEW_SERVER` and `CONNECT_VOICE`.
- `LIVEKIT_WS_URL` is the client-facing connection address. Docker Compose automatically supplies the backend-only internal `livekit` service address for admin verification and revocation, without requiring another production `.env` setting.
- If a member is kicked, banned, leaves the server, deletes their account, is disconnected by a moderator, or loses active voice permissions through role/channel overrides, the backend clears the runtime voice session and asks LiveKit to remove that participant from the room. Deleting a voice channel or a server closes its LiveKit rooms (`DeleteRoom`, with a short-lived admin token that carries `roomCreate`).
- This server-side removal is required because a modified client could ignore WebSocket leave events while keeping an already-established LiveKit media connection alive.
- Every LiveKit join needs a voice session: 30 seconds after `participant_joined`, a participant whose client never sent `JoinVoice` is removed, so nobody can listen unseen by the voice list or escape voice moderation. The same check replaces the participant SID a client reported with the one LiveKit knows. Switching channels removes the participant left in the previous room, on one connection as well as across devices.
- If LiveKit is unavailable during revocation, Voxpery still clears local voice state, logs the failure for operators and retries the LiveKit removal in the background (after 1, 5, 15, 30 and 60 seconds). This covers the `participant_joined` webhook check and the moderation fallbacks too. When a permission change cannot list a room's participants, that room is rechecked in the background on the same schedule instead of being skipped.

### Confirmed Moderator Moves

- A moderator move remains pending while the target client reconnects to the destination voice room.
- The target reuses its already-authorized live microphone source while switching rooms, so a background browser tab does not need a new `getUserMedia` permission cycle before it can complete the move.
- The target acknowledges the request only after its LiveKit join promise settles. The server then tolerates short participant-visibility delays while verifying the destination room and authenticated identity before cleaning up a stale source-room participant. LiveKit's returned SID is authoritative and replaces a stale client-reported SID from a fast room switch.
- The move audit entry is written only after that verification succeeds. Permission, destination access, client, LiveKit, and timeout failures return an explicit result to the moderator without a successful audit entry.
- Voice moderation follows explicit mute, deafen, move, disconnect, or full-admin permissions independently of role position. Those permissions are evaluated on the voice channel, so channel and category overrides apply (a role denied Mute Members on one voice channel cannot server-mute there). Account and role-management actions retain their separate hierarchy protections.
- A participant with the corresponding permission can clear their own server mute or deafen from the voice participant menu. An explicitly self-targeted moderation request cannot add a server restriction; ordinary self-mute and self-deafen remain separate controls. The server checks both the permission and the stored restriction before changing it and records the action in the moderation audit log.
- A timeout covers voice: while it lasts the member cannot join the server's voice channels, and one given to a member in voice removes them through the same revocation path as a lost permission. When it ends or is cleared they can join again.
- A server mute or deafen is stored on the membership and stays after the member leaves voice. Moderators see it in the member menu and in Server Settings → Safety → Voice Restrictions and can lift it while the member is not in this server's voice (`DELETE /api/servers/:server_id/members/:user_id/voice-moderation`, server-level permissions); in voice it is changed from the voice participant menu. A join that was under way when it was lifted may have read the old state, so the member's voice session (voice list and LiveKit permissions) gets the stored state right after the change and once more a few seconds later.

### Room Events

- `TrackSubscribed`: Remote peer published audio/video -> add to `remoteStreams`
- `TrackUnsubscribed`: Remote peer unpublished -> remove from `remoteStreams`
- `ParticipantConnected`: A new participant identity plays a rising join cue; the initial room snapshot and reconnect snapshot stay silent.
- `ParticipantDisconnected`: An explicit leave or removal plays a descending leave cue immediately. A network-related or unknown departure waits three seconds; returning with the same identity cancels both transition cues. Media and presence cleanup still happen immediately.
- `Reconnecting`/`Reconnected`: Suspend pending participant cues, re-subscribe tracks, refresh stats, and silently hydrate the current membership snapshot.
- While the room is `reconnecting`, or `signalReconnecting` for more than two seconds, the call box and the stage say "Reconnecting…" until it is `connected` again (`useCallReconnecting`). Only a lost media connection says that others cannot hear the user, dims the tiles and hides every speaking light.
- `Disconnected`: Final media disconnect -> clear local voice state; rejoining requires an explicit user action (never automatically bypass revocation).

### Channel Membership and Departures

Who is in a voice channel has one source: the server's runtime voice session, delivered to clients as `VoiceStateUpdate` and kept in the app store's `voiceStates`. Everything the channel shows is derived from it, and LiveKit media is joined onto that membership, never the reverse.

- The channel list, the voice stage, the floating player and the leave/join cues all read `voiceStates`. A remote camera or screen-share tile is rendered only while its owner is in the current channel there, so a participant the server has removed disappears at once even while LiveKit still holds their last frames.
- LiveKit events also write presence (`reconcileLiveKitVoicePresence`), but those writes are marked so they do not count as server departures. A server-reported departure plays the leave cue immediately; LiveKit's later disconnect for the same identity finds it already played. A server-reported return that LiveKit never dropped replays the join cue. LiveKit-only departures keep the three-second grace described under Room Events.
- A server-reported departure does not close the LiveKit connection itself, so a short WebSocket drop on the other side does not cut their audio. Instead the server removes the departed LiveKit participant: 1.5 seconds after an explicit `LeaveVoice` (covering a closed tab or browser whose LiveKit leave never arrived) and, when the WebSocket holding the session closes, only after a 10-second reconnect grace and only once LiveKit no longer has the participant or a check fails (see below). The removal is skipped when the user has rejoined the same channel meanwhile. LiveKit removes participants by identity, so the server removes one only when its SID is the one the departed session reported; a different SID, or any participant when the departed session never reported its SID, may be a fast rejoin that has yet to send `JoinVoice` and gets the claim window instead, so a fast rejoin is never cut.
- A server restart does not end calls. A server that is shutting down skips the departure handling above: LiveKit participants and voice claims stay, and each client rejoins with `JoinVoice` once its WebSocket is back. Sixty seconds after startup the server looks at the voice claims left in Redis; a claim whose user has no voice session on any instance belongs to a client that did not return, so its LiveKit participant is removed, the claim is cleared and the departure is announced. The same pass cleans up after a crash.

### One Device per Voice Session

A voice session belongs to the WebSocket connection that joined, not to the account. Opening Voxpery on a second tab or device therefore does not mark that device as connected: only the device that joined records the channel locally, while every device still sees the account in the channel list. A device that is not connected sees "You are in this channel on another device" (or "in voice on another device") on the voice channel page, and its button reads "Join here".

Joining from the second device moves the call: LiveKit allows one participant per identity and disconnects the first device with `DUPLICATE_IDENTITY`, and the server sends `VoiceSessionMoved` to the connection that held the session. The first device then leaves locally without `LeaveVoice` and shows a "Voice moved" notice. Other participants hear no leave or join cue, because the account never left the channel. Only the holding connection can end the session; when it closes, the session ends even while other tabs of the account stay open.

### Short Connection Drops

When the WebSocket that holds a voice session closes without `LeaveVoice` (a network blip, a switch between Wi-Fi and mobile data), the server keeps the session for 10 seconds (`VOICE_RECONNECT_GRACE`). During the grace nobody is told the user left and their LiveKit participant stays, so audio usually goes on. A client that reconnects and sends `JoinVoice` for the same channel in time keeps the call, and the others see no leave or join. The reconnect may land on another instance: the grace ends quietly there too. An explicit leave, a kick, a move or a server shutdown act at once as before.

Leaving on purpose is not a dropped connection and gets no grace. Closing or reloading a tab sends `LeaveVoice` on `beforeunload` and on `pagehide` (which also fires where `beforeunload` does not, such as mobile browsers), and LiveKit disconnects itself when the page goes away. The desktop app quits from the tray, quits when its window is closed and does not stay in the tray, and restarts after a server change only after the page has left voice: the shell sends `voxpery://quit-requested`, the page sends `LeaveVoice`, disconnects from LiveKit and waits until the socket has sent the leave (at most one second), then answers `desktop_ready_to_quit`; without an answer the shell quits after 1.5 seconds (`src/app_exit.rs`). Installing an update leaves voice once the download has finished, just before the installer closes the app. In all of these the others see the user leave at once.

When the grace runs out, the server asks LiveKit whether the participant is still in the room. A phone browser in the background often loses the WebSocket but keeps the call, so while LiveKit has the participant the session goes on: the user stays in the channel for everyone and can return to it with `JoinVoice` without a leave or join. The instance that held the session keeps reporting it to the other instances (`voice_detached_sessions`). Every 30 seconds (`VOICE_DETACHED_CHECK_INTERVAL`) it checks again: LiveKit still has the participant, the session the connection was opened with is still valid (not signed out, expired or disabled, legal consent current) and the user may still join the channel (no ban or timeout, permissions). A failed check removes the LiveKit participant and announces the departure; three failed LiveKit lookups in a row end the session too. LiveKit's `participant_left` webhook ends it at once when the call itself drops, and it ends after an hour without a WebSocket at the latest (`VOICE_DETACHED_MAX`). Without LiveKit configured, or when LiveKit does not have the participant, the session ends with the grace as before. While the WebSocket is gone the user shows as offline.

A call survives an outage of about 20 to 40 seconds when LiveKit can reconnect. LiveKit gives the silent participant up much earlier, so its `participant_left` webhook ends the voice session, and the server's `VoiceStateUpdate` departure reaches the client when the network returns, often before LiveKit has reconnected. The client answers a departure in this order (`src/webrtc/voiceDeparture.ts`): while LiveKit is reconnecting it waits; once LiveKit is connected again (or was, within the last 30 seconds, or messages came again after a silence) it sends `JoinVoice` and `SetVoiceControl` once; otherwise it leaves. When LiveKit joined again as a new participant the client reports the new SID at once, so the late end of the old one does not end the call. If the server does not list the user within 10 seconds, or a second departure follows, the call is over.

A call that an outage did end is explained: "Your voice call ended" with "Join again", also when LiveKit gives up by itself.

A removal by a moderator (`VoiceMemberDisconnected` just before the departure) ends the call at once with its own notice. The server also remembers it for five minutes (`voice:removed:` in Redis): a `JoinVoice` of a client that had lost its network and did not hear of the removal is answered with the same two events and its LiveKit participant is removed. LiveKit itself would let that client back in with the token it has, so the `participant_joined` webhook checks this too and takes it out before anybody hears it. Joining on purpose asks for a new LiveKit token first, which lifts this.

A desktop app killed in a call (an installer replacing it, a crash, Task Manager) cannot send `LeaveVoice`, so its session would wait for LiveKit to notice the call is gone, up to about a minute. The desktop app therefore remembers the call it is in on the device (`src/webrtc/abandonedVoiceCall.ts`, `voxpery-voice-call`, refreshed every 30 seconds and forgotten when it leaves). Started again within three minutes of the last refresh and not in a call, its first WebSocket connection sends `LeaveVoice`, which ends a session no connection holds any more right away; while another device's connection holds the session, the server ignores it. Browsers do not do this, since another tab of the same account may hold the session; closing a tab sends `LeaveVoice` anyway.

While the user is in voice and the browser reports itself online, the client sends its first WebSocket retry at once instead of after the random 0-3 second spread, so a short drop is back well inside the grace.

### Mobile Browser Lifecycle

- Hiding Voxpery does not leave the voice room. Microphone subscriptions remain active; video subscription optimizations remain independent.
- On visibility return, page restore, focus, network recovery, or a user gesture, a still-connected room resumes its suspended/interrupted AudioContext. An ended microphone is re-captured only while visible; a live browser-muted track is not replaced merely because the OS temporarily interrupted it.
- Recovery is coalesced per room and discarded after leave, channel change, or teardown. Replacement tracks stay disabled until current self-mute, self-deafen, and server moderation controls are reapplied. Stale device requests are stopped rather than cached into a later session.
- A foreground/network-return event retries a disconnected application WebSocket even if its bounded background retry budget was exhausted. Healthy/connecting sockets are not duplicated; logout and auth-expired closure prohibit this retry. The existing reconnect callback resynchronizes active voice presence and controls.
- On phones the published microphone normally passes through Web Audio for the input volume. A phone browser may suspend Web Audio in the background, which would silence that track although the microphone keeps running, so while the page is hidden the phone publishes the microphone as captured (browser echo cancellation and noise suppression still apply, the input volume does not) and switches back to the processed track when the page is shown again (`createBackgroundMicrophoneSwitch`).
- Android browsers can still suspend capture, networking, or the page itself while another app is foregrounded or the screen is locked (for example in battery saver). The web/PWA client cannot guarantee uninterrupted background microphone access. No timer, silent-audio, or wake-lock workaround is introduced.
- v0.5.2 shipped a Media Session anchor (an inaudible looping audio file meant to give Android calls a system media notification); v0.5.3 removed it because it showed no notification on a real Android phone in Chrome or Firefox and only kept audio playing. A persistent "in a voice channel" notification and surviving the background need a native Android app.
- Autoplay/permission failures remain visible as voice errors. A subsequent gesture retries audio recovery; platform behavior must be verified on the affected physical device. Mobile viewport emulation is not background-audio validation.

Platform references: [Chrome Page Lifecycle](https://developer.chrome.com/docs/web-platform/page-lifecycle-api), [AudioContext states](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/state).

## Audio Pipeline

### Input Chain (Microphone -> LiveKit)

```
Raw mic track
    |
getUserMedia({
  noiseSuppression: <phones only, On/Off from settings>,
  echoCancellation: <On/Off from settings, On at first>,
  autoGainControl: !noiseSuppression
})  <- on computers RNNoise is the only noise suppression; the browser's joins only if RNNoise fails to load
    |
AudioContext.createMediaStreamSource
    |
High-pass filter
    |
RNNoise AudioWorkletNode (ML-based denoiser)
    |
Speech / transient cleanup stage
    |
Low-level noise tamer (post-RNNoise floor shaping, gains driven by an AudioWorklet)
    |
VAD tap -> speaking-detector AudioWorklet (post-denoise + post-floor suppression, pre-volume)
    |
GainNode (input volume)
    |
Published-track health monitor
    |
LiveKit LocalAudioTrack (high-quality mono Opus with DTX + RED)
    |
Room.localParticipant.publishTrack
```

### Noise Suppression

- **RNNoise WASM**: ML-based denoiser (Mozilla-grade, open source)
  - Two builds with the same model: our own with WebAssembly SIMD (`src/webrtc/rnnoise-simd/`, made by `apps/web/rnnoise/build.sh`), which needs about 0.27 ms for 10 ms of sound where the other one, `@shiguredo/rnnoise-wasm`, needs 0.88 ms (Node on one Linux machine), and that package for browsers without SIMD. Both pass the speech test (`npm run test:voice`) with the same numbers
  - Its files (3.6 MB) are fetched when a computer user points at a voice channel or joins one, and only with noise suppression on. Their names carry a hash of their content, so an update that does not change them downloads nothing again
  - Implemented via `@shiguredo/rnnoise-wasm` v2025.1.5 (maintained by Shiguredo, Japanese Jitsi infrastructure company)
  - Runs inside an `AudioWorkletNode` for low-latency realtime processing
  - Removes keyboard clicks, fan noise, background hum while preserving voice clarity
  - While RNNoise is loading, the worklet briefly outputs silence instead of raw mic audio so startup cannot leak background noise before the denoiser is ready
  - Toggle: Live on/off in Voice Settings (no voice channel re-join required)
  - It gets the sound without the browser's noise suppression. With both, RNNoise removed parts of the speech: in a simulated headset call 5% of the speech was cut by more than 12 dB with nobody else talking, and 10% to 30% while someone else talked
  - While RNNoise hears speech, and 200 ms after, a fifth of the original sound (-14 dB) stays in its output, so a word it takes for noise dips instead of vanishing (`rnnoiseDryMix.ts`)
  - `npm run test:voice` (`apps/web/voice-check/`) runs recorded speech, normal, quiet and with someone else talking, through the real chain (`micProcessingGraph.ts`) and fails when too much is cut. It runs in the preflight of a desktop release, not on pull requests
- **Echo cancellation** is the browser's, on at first. Voice Settings can turn it off for headphone users whose voice is cut while others talk; a change during a call captures the microphone again
- **Simple user-facing model**
  - Voice Settings intentionally exposes only `Off` / `On`
  - When `On`, Voxpery automatically changes cleanup strength based on the current **Input sensitivity** threshold
  - This keeps `Custom` sensitivity values logically aligned with the actual environment instead of tying suppression strength to preset names only
  - `Custom` keeps the same isolation style as the default profile; only `Studio` intentionally disables the aggressive cleanup path
- **Threshold-based suppression tuning**
  - `-100 .. -53 dB` -> `balanced` cleanup
  - `-52 .. 0 dB` -> `high` cleanup
  - In practice:
    - quieter and everyday thresholds use the recommended balanced cleanup
    - noisier thresholds apply stronger cleanup for keyboard and room noise
- **High-pass cleanup**
  - A high-pass stage removes low rumble, desk vibration, plosive energy, and some breath boom before denoising
- **Low-level noise tamer**
  - A gentle post-RNNoise gain stage reduces very quiet residual noise between phrases without hard-gating speech
  - Helps with dip hiss, room hum, and lingering background texture while keeping speech natural
  - Its analysis runs on the audio thread (`voice-processing-worklet.ts`, `voxpery-mic-suppression` processor) at a fixed 60 analysis frames per second and drives both gains through AudioParam connections, so it keeps working while the tab is hidden or the desktop window is minimized. Settings reach it as messages when they change; it does not read storage while running. If the worklet cannot load, both gains stay at 1 and the microphone is sent without this stage.
- **Post-suppression VAD tap**
  - The mic test monitor and local speaking indicator now read from the signal after residual floor attenuation
  - This keeps the glow and mic test closer to the audio Voxpery would actually send, so keyboard, mouse, and breath noise are less likely to appear as speech
- **Preset-aware DSP behavior**
  - With suppression enabled, Voxpery adjusts multiple stages together:
    - low-pass filtering for high-frequency keyboard/transient cleanup
    - click / transient attenuation
    - speech-presence shaping
    - compressor strength
    - residual noise floor attenuation
  - `Balanced` is the recommended default. It keeps a `110 Hz .. 7.6 kHz` post-denoise band, uses gentle `2.6:1` compression, and keeps detected speech above a `0.90` residual-floor gain so everyday voices retain body and upper detail.
  - `Noisy room` remains stronger without collapsing into a telephone-like voice band. It keeps a `145 Hz .. 5.6 kHz` band, uses bounded `4.8:1` compression, and keeps detected speech above a `0.82` residual-floor gain.
  - Spectral isolation and attack/recovery smoothing are profile-aware: `Balanced` recovers speech faster and attenuates it less, while `Noisy room` applies stronger isolation only to noise-dominant frames such as keyboard and fan fixtures.
  - Clean speech bypasses post-RNNoise floor and spectral attenuation in both presets. `Balanced` treats sound above -52 dB after RNNoise as speech, so quiet speakers are as loud as others; `Noisy room` may apply bounded cleanup but must not mute or hard-gate it.
- **Microphone publish quality**
  - Firefox, Chromium, and desktop webviews use the same 48 kHz processing graph required by RNNoise. A zero-volume connection to the hardware destination keeps that graph rendering without playing the local microphone through the speakers.
  - **One AudioContext** (`apps/web/src/sharedAudioContext.ts`): the microphone chain, the local and remote speaking detectors, received-audio mixing on the web, voice cues and message notifications all run in the page's one AudioContext. Every running context keeps an output stream and audio rendering thread busy even while it plays silence, so the context runs only while something holds it: a call from the start of the join until it ends, a remote playback graph while it exists, a cue or notification for its length plus a short tail. 1.5 s after the last hold ends it is suspended, and a context resumed by code that does not hold it is suspended again. The opt-in screen-audio PCM diagnostics read the context without holding it, so they measure only while a call keeps it running and never wake it.
  - While the microphone is muted (by the user or the server), RNNoise passes audio through instead of denoising silence; it stays loaded, so unmuting needs no model load.
  - Browser identity never bypasses noise suppression. If Web Audio is unavailable before publication, Voxpery uses the browser-native capture track; it does not replace a healthy processed sender based on a browser-local analyser reading.
  - Built-in input profiles are authoritative for activation mode and suppression, while explicit push-to-talk remains available through the custom profile. Phones and tablets without a mouse are not offered it, because it needs a key to hold.
  - The selected microphone track is published as mono Opus at 48 kbit/s on every device (`MICROPHONE_AUDIO_PRESET`). The microphone chain already cuts everything above 7.6 kHz, so a higher rate carries nothing more. With RED a speaker sends about 90 kbit/s.
  - DTX remains enabled to avoid sending unnecessary silence, and RED remains enabled for packet-loss resilience.
  - Stereo is forced off for microphone audio so bitrate stays focused on voice clarity rather than duplicate channels.
  - If the raw capture track ends or the operating-system default input changes during a call, Voxpery re-captures the preferred/default device and atomically replaces the existing LiveKit sender track. The working publication remains in place until the replacement is ready.
- **Why RNNoise?**
  - Browser native `noiseSuppression` is too weak for noisy backgrounds
  - Krisp required LiveKit Cloud (self-hosted setups can't use it)
  - RNNoise is open-source, battle-tested (Jitsi, WebRTC-based apps), works self-hosted

### Voice Activity Detection (VAD)

Two modes:

1. **Voice Activity**: Mic pickup and speaking feedback follow the configured RMS threshold
   - A speaking-detector AudioWorklet (`voxpery-voice-activity` processor) reads RMS and the spectrum from the post-suppression signal (`post-denoise`, `post-floor-suppression`, `pre-volume`) on the audio thread, at a fixed 60 analysis frames per second rather than the display refresh rate, and posts only speaking changes to the page. It keeps working while the tab is hidden or the window is minimized; threshold and suppression changes are sent to it when the settings change.
   - Threshold crossings update speaking state without replacing or restarting the published WebRTC sender track
   - The light turns on within a few frames and goes out once the raw level has stayed below the off threshold for 267 ms (`SPEAKING_HOLD_FRAMES`, `voiceGate.ts`), so it follows the voice without blinking between words. A moving photo plays on for one second after the light goes out.
   - Suppression-enabled mode requires consecutive speech-like frames before reporting speech, and aggressive isolation rejects noise-dominant frames such as keyboard clicks, mouse clicks, and breath-heavy broadband noise
   - Quiet transport is handled by the processed audio pipeline and Opus DTX. Manual mute, deafen, and push-to-talk remain the only controls that change the microphone's published state.
2. **Push-to-Talk**: Manual control via keyboard (default: `V` key)
   - Web uses focused-tab `keydown`/`keyup` events.
   - Desktop: while the user is in a voice channel, the shell watches the selected key without taking it from other applications (a low-level hook on Windows, XInput2 raw events on X11, a listen-only event tap on macOS) and reports `Pressed` and `Released`, so transmission follows the held key while Voxpery is unfocused, minimized, or in the tray, and the key still types everywhere. On Wayland, and on macOS until Input Monitoring is allowed, push-to-talk works only while Voxpery is focused. Details: `docs/DESKTOP_RELEASE_HARDENING.md` 2.2.
   - The mouse side buttons (4 and 5) can hold push-to-talk too; the page cancels their back/forward navigation.
   - Focus loss, voice-mode changes, channel leave, and shortcut capture fail closed by returning the microphone to the non-transmitting state.
   - On Windows, an elevated game hides its input from a non-elevated Voxpery process because of OS integrity-level isolation; run both applications at the same privilege level.

### Mute And Deafen Shortcuts

- Mute and deafen each have their own shortcut, unassigned at first: a single letter, digit, function key, or modifier combination from `Settings -> Voice & Microphone`.
- On web, a shortcut works only while the Voxpery tab is focused, as required by browser security restrictions.
- In the desktop app, the shortcuts also work in other applications, minimized or in the tray included, while the user is in a voice channel; they are watched like push-to-talk and never block their keys there.
- The shortcuts dispatch through the same mute and deafen controls used by the call bar, so microphone tracks, LiveKit state, realtime voice control state, and local cues stay synchronized.
- Unmodified keyboard shortcuts are ignored while typing in editable controls. The same key cannot be assigned to two of mute, deafen and push-to-talk.
- Deafening by key turns the microphone off too; pressing it again brings back the microphone state from before, as the button does. The deafen key does nothing outside a voice channel or while the server has turned the user's sound off.

### Sensitivity Threshold

- **Range**: `-100 dB .. 0 dB` in the UI (`0..100` internal slider scale)
- **Presets**:
  - `Balanced` (`-58 dB`) - recommended default for everyday use
  - `Noisy room` (`-40 dB`) - stricter for louder environments with keyboard, mouse, fan, or breath noise
  - `Custom` - manual threshold control across the full `-100 .. 0 dB` range
- **Default preset**: `Balanced`
- **Mapping**:
  - UI shows a natural `-100 .. 0 dB` scale
  - internally the slider is stored as `0..100`, with each step representing roughly `1 dB`
  - `0` -> `-100 dB`
  - `42` -> `-58 dB` (`Balanced`)
  - `100` -> `0 dB`
- **Hysteresis**: `offThreshold = onThreshold * 0.14` to prevent rapid on/off flicker during speech pauses

### Output Chain (Remote Audio)

```
LiveKit RemoteTrack
    |
MediaStream
    |
Browser: per-source Web Audio gain/destination graph
Tauri/mobile: independent direct <audio> output per source
    |
Speaker
```

- **Output volume**: Global 1-100%, per-peer microphone 0-200% (0-100% on phones), and per-screen-share audio 0-100%. A person the user blocked starts muted; unmuting them from their menu is remembered on that device until the block ends, and their own level stays saved.
- **Desktop-safe playback**: Tauri plays each remote microphone and watched screen-share track through its own direct media element. This avoids routing incoming audio through a WebView-specific `MediaStreamAudioDestination` bridge while preserving source-level mute, volume, output-device, and playback recovery controls.
- **Stable startup**: Output-device changes are serialized per media element, and an unchanged remote track has at most one pending playback start. Initial LiveKit subscription and mute-state events therefore cannot restart watched screen audio while the first playback promise settles.
- **Source-aware browser dynamics**: Browser microphone amplification keeps its peak limiter, while screen-share audio bypasses voice compression so music and game dynamics are preserved. Tauri and mobile web keep the more resilient direct media path.
- **Deafen**: Mutes remote microphone playback while leaving watched screen-share audio under its independent stream volume/mute controls. The server also stops sending the microphones meanwhile (`syncMicrophoneDownload`), so nothing is downloaded that nobody hears; the speaking lights of others, which are measured from that sound, stay off until then.
- **Immediate deafen**: Every active browser microphone bus is set to zero synchronously with the control click. Direct Tauri and mobile microphone elements are muted in the same pass, and newly subscribed microphone outputs start muted while deafened, closing reconnect and render/effect windows where voice could otherwise leak briefly.
- **Track-level deafen guard**: Remote microphone `MediaStreamTrack` playback is disabled locally while deafened and the policy is re-applied on subscribe, LiveKit `TrackMuted`/`TrackUnmuted`, remote stream refresh, and reconnect. This is applied after LiveKit updates the underlying track's enabled state, while screen-share audio remains independent.
- **Deafened speaking feedback**: Self-deafen and server-deafen suppress remote speaking rings in both the channel sidebar and voice stage. The underlying speaking state remains intact, so indicators resume immediately after undeafen without waiting for a new speaking event.
- **Remote speaking detection**: Each received microphone feeds a `voxpery-remote-speaking` AudioWorklet processor in the page's one AudioContext. It reads the RMS of all received audio 60 times per second (on at 0.005; off after 267 ms below 0.00175, the same hold as the user's own light) on the audio thread and posts only when speaking starts or ends, so the main thread runs no timer per participant. LiveKit does not forward the RTP audio-level header extension to subscribers, so `RTCRtpReceiver.getSynchronizationSources()` carries no level to read instead.
- **Speaking redraws**: Each avatar, stage tile and camera ring reads its own participant's speaking state, so a speaking change redraws only that participant's indicator, not the channel list, call bar or stage. The ring is a pre-drawn layer that fades in with `opacity` only (no animated shadows, filters or transforms), and it switches without a fade when the system asks for reduced motion. The call ping is sampled into a store of its own that only the line under the channel name in the call box reads, and it changes only when the shown whole-millisecond value changes.
- **Share screen**: The button shows wherever the browser has `getDisplayMedia`, also on phones: Safari from iOS 27 has it, browsers on Android do not.
- **Watch screen share**: Screen-share video and shared audio remain unsubscribed until the viewer chooses `Watch stream`; `Stop watching` removes only those viewer subscriptions while the peer's normal microphone audio remains active.
- **Pre-join media presence**: Server members can see a camera icon and `LIVE` screen-share badge beside voice participants before joining the channel. These indicators use the server-broadcast voice control state and do not subscribe the viewer to media.

### Input and Output Device Selection

- New users and users who leave device selection on `Windows Default` follow the current system default microphone and speaker.
- Explicit microphone and speaker selections remain stored and are reused while those devices are available.
- If a stored custom device is unplugged, removed, or no longer exposed by the browser, Voxpery uses the system default in its place and keeps the choice, also across reloads. The settings show the default while it is in use, and a short notice tells the user when a call runs on the default microphone instead of the chosen one.
- Device changes are reconciled during an active call (`src/webrtc/hooks/useMicrophoneRecovery.ts`, and `ActiveCallBar` for playback). A removed custom input or a changed system default triggers a debounced capture rebuild, and the call returns to the chosen microphone and speaker when they are connected again, without leaving the room.
- A lost microphone is captured again with up to three attempts over a few seconds. Desktop browsers and the desktop app do this in the background too; a phone waits until Voxpery is in the foreground. When every attempt fails, the user gets a notice, and a system notification if Voxpery is in the background and notifications are on.
- Permission failures, devices that are temporarily busy, and output-selection policy failures do not overwrite a valid custom preference.
- The same microphone fallback is used by call preflight, LiveKit capture, the microphone test, and the legacy WebRTC path.
- Mobile browsers use their hardware/browser AEC and noise suppression with a lightweight Web Audio gain path. They skip the desktop RNNoise analyser/refinement loop and play remote microphone tracks through the browser's direct media path, so capture and multiple remote playbacks do not compete for the mobile main thread.
- Desktop browsers and the desktop app also play remote microphone and watched screen audio directly at normal volume. The independent Web Audio voice gain path is created only for an explicit per-user voice level above 100%; screen audio remains direct and independently controlled from 0% to 100%. Chromium decodes received voices only while a media element plays at least one of them, so a second, muted element plays the received stream beside the amplified one; without it Web Audio gets silence as long as everyone heard in the call is above 100%. In the desktop app the amplified path is watched as well: when the media server reports the person as speaking in three checks, half a second apart, and no sound reached Web Audio in between, every voice returns to direct playback and the slider ends at 100% until the app starts again. Phones never amplify, so their slider ends at 100% too; a louder saved value counts as 100% there and stays saved.

## Screen Sharing

### Resolutions & Bitrates

| Quality   | Resolution | FPS | Bitrate (Mbps) | When |
|-----------|------------|-----|----------------|------|
| Auto      | 1080p      | 60  | 8.0            | Default where the graphics card encodes the share (H.264) |
| Auto      | 1080p      | 30  | 6.0            | Default with a software encoder (VP9/VP8, or after the H.264 check falls back) |
| Games and video | 1080p      | 60  | 8.0            | Picked by the sharer |
| Text and work | 1080p      | 30  | 6.0            | Picked by the sharer |
| Slow connection | 720p       | 60  | 5.0            | Picked by the sharer |

The share button first opens a small dialog that asks only for the stream quality (Auto, Games and video, Text and work or Slow connection; the last choice is selected, Auto at first), then the system's screen and window picker (`src/components/ActiveCallBar.tsx`, `src/webrtc/screenShareQuality.ts`); screens, windows and games are not told apart. The sharer's own stream tile has the same choices in a quality menu: a choice there applies to the running share without restarting it (`applyConstraints` on the capture track for the size and frame rate, `RTCRtpSender.setParameters` for the full layer's bitrate and frame rate caps and the 720p layer's scale, which dynacast leaves alone since it only switches layers on and off) and is remembered on this device (`voxpery-screen-share-quality`). The old dialog's setting (`voxpery-settings-screen-share-quality`: Presentation, Video, Gaming) is ignored and deleted. Every quality keeps the frame rate first (`maintain-framerate`): when the CPU cannot keep up, the resolution drops. When the upload cannot keep up, the share goes on in its 720p layer (see below).

### The bar shown while sharing (Windows desktop app)

WebView2 shows its own "tauri.localhost is sharing your screen" bar and has no setting for it. The desktop app shows a Voxpery bar instead, in the middle above the main display's taskbar: what is shared, Stop sharing and Hide (`src/hooks/useWindowsShareBar.ts`, `share-bar.html`, `apps/desktop/src-tauri/src/share_bar.rs`). It is a small window that stays above others, never takes the keyboard from a game, and is left out of captures, so viewers do not see it (Windows 10 version 2004 and later). The app hides WebView2's bar only after its own is on screen; it finds that window by its process, its "always on top" style, its height and the page's host in its title. If it is not found within 10 seconds, both bars stay and either one ends the share. The window is created with the first share, then hidden and used again: destroying a window while the app runs can crash or freeze it (tauri-apps/tauri#16811).

Browsers and the macOS and Linux apps keep the bar or indicator of their own system.

### A watched stream in its own window

"Open in its own window", on the stream's tile and on the small floating preview, moves a watched stream to a separate window that stays above other windows (`src/webrtc/streamWindow.ts`, `src/hooks/useStreamWindow.ts`, `src/components/StreamWindow.tsx`). Voxpery then shows no second copy of the picture; the tile says where the stream is and can bring it back.

| Where | How | Always on top |
| --- | --- | --- |
| Chrome and Edge on a computer, Firefox 151 and later | Document Picture-in-Picture | Always, the browser decides |
| Windows and macOS desktop apps | An empty window of the app (`apps/desktop/src-tauri/src/stream_window.rs`) | On at first, can be turned off; the choice is remembered |
| Safari, phones, the Linux desktop app | Not offered | |

- The video is drawn in the new window by the same page, so the stream is received once and at the size of that window. The page tells LiveKit that the video is still on screen while Voxpery itself is hidden or minimized; otherwise adaptive streaming would pause it.
- Closing the window, or "Return to Voxpery", brings the stream back. "Stop watching", leaving the channel and the end of the share close the window. A share that ends without notice is closed after the 5 s in which it may come back (`SCREEN_REPUBLISH_GRACE_MS`).
- The desktop app hides this window and uses it again instead of destroying it, for the same reason as the share bar.

### Screen-share audio by system

Whether a share can carry sound is up to the engine's own capture; Voxpery adds no native audio capture of its own.

| Sharer | Sound |
| --- | --- |
| Windows desktop app (WebView2), Chrome, Edge, Opera, Brave on Windows | Tab, window or entire-screen sound; Voxpery's own call audio is left out (`restrictOwnAudio`). |
| Linux desktop app (CEF) | System sound for windows and the entire screen through Chromium's PulseAudio/PipeWire-Pulse loopback, which the app turns on at startup (`PulseaudioLoopbackForScreenShare`, off by default in Chromium). Chromium cannot leave its own output out on Linux, so the call's audio may be captured with it. |
| Chromium browsers on Linux and macOS | Tab sound; window and screen sound only where Chromium offers it. |
| macOS desktop app (WKWebView), Safari, Firefox | None: the engine captures no screen-share audio (`src/webrtc/screenShareAudioSupport.ts`). The share starts with an info notice, and the sharer's stream tile says "No screen audio on this system". |

### Implementation

```typescript
const stream = await navigator.mediaDevices.getDisplayMedia({
  video: { width: { ideal: 1920, max: 1920 }, height: { ideal: 1080, max: 1080 }, frameRate: { ideal: 60, max: 60 } },
  systemAudio: 'include',
  audio: {
    restrictOwnAudio: true,
    suppressLocalAudioPlayback: false,
  } // Exclude Voxpery's own call audio while keeping the call audible locally
})
await room.localParticipant.publishTrack(videoTrack, {
  source: Track.Source.ScreenShare,
  screenShareEncoding: { maxBitrate: 8_000_000, maxFramerate: 60 },
  videoCodec: 'h264', // hardware where available; otherwise 'vp9', or 'vp8'
  scalabilityMode: undefined, // 'L1T3' for VP9
  simulcast: true,
  screenShareSimulcastLayers: [screenShare720p30], // plus the full picture
  backupCodec: true, // VP8 for viewers that cannot decode H.264/VP9
  backupCodecPolicy: BackupCodecPolicy.SIMULCAST, // H.264 only
})
audioTrack.contentHint = 'music'
await room.localParticipant.publishTrack(audioTrack, {
  source: Track.Source.ScreenShareAudio,
  audioPreset: AudioPresets.musicHighQualityStereo, // 128 kbps Opus
  forceStereo: true,
  dtx: false,
  red: true,
})
```

Screen publishing uses H.264 where the graphics card can encode it, so a shared game costs the GPU's video engine (NVENC, Quick Sync, AMF, VideoToolbox) instead of a CPU core: Chromium and WebKit on Windows and macOS (`src/webrtc/hardwareVideoCodec.ts`). Senders offer the H.264 High profile before Constrained Baseline: LiveKit answers with the first profile offered, and Chromium encodes Constrained Baseline only in software (OpenH264), while its hardware encoders (D3D12, Media Foundation) take High. Browsers list High only where a hardware encoder provides it, so devices without one keep their order. Firefox (OpenH264 is software) and Linux (Chromium has no hardware H.264 encoder by default) use VP9, or VP8 where VP9 is missing. After an H.264 share starts, the client reads `powerEfficientEncoder` (or the encoder name) of the full picture's layer from the sender's statistics every two seconds until the encoder is known (after half a minute every ten seconds, for five minutes at most); `navigator.mediaCapabilities.encodingInfo` cannot tell, it reports every codec as not power efficient. A software H.264 encoder (no graphics card, remote desktop, old driver) makes the share switch to VP9 once, which viewers see as a short restart, and the device shares with VP9 for the next day. The switch needs three software reads in a row of a picture of at least 360p: graphics cards refuse very small pictures, so Chromium encodes those in software and moves to the graphics card by itself when the picture grows, and a shared full-screen game can be captured as 2x2 pixels for its first 15 seconds. Browsers show these statistics only while the page captures the microphone or camera; when they stay hidden the share keeps H.264.

A share goes out in two layers (`screenShareSmallLayer`): the full picture and one that fits 1280x720 at 30 fps and 1.5 Mbit/s. Nobody gets a share smaller than that: a line too slow for it freezes the picture, while the sound goes on. A 720p 60 fps share gets a second layer of the same size at half the frames; a window that is hardly larger than 720p, or smaller, goes out in one layer. `readCaptureSize` waits for the first frame, because Chrome's `getSettings()` gives the size that was asked for until then. Viewers get the full picture whatever the size of their tile: adaptive stream asks for the tile size times a pixel density of 8, more than any layer has, so LiveKit drops a viewer to 720p only when their connection cannot carry the full picture. Cameras work the same way with their three layers. Adaptive stream still pauses video that is off screen or in a background page, and dynacast stops a layer nobody watches.

**When a line gets weak for a while**, both WebRTC (the sender's line) and the LiveKit server (the viewer's line) return to full quality very slowly on their own, so Voxpery helps both:

- *Sender* (`watchUploadBandwidth`, `uploadBandwidth.ts`; shares and cameras): WebRTC raises a lowered estimate by only about 8% a second, so the full layer would be missing or stutter for over 20 seconds on a line that can carry it. The client checks every 2 seconds. When the full layer lags behind the capture while the estimate is low, it sends only the smallest layer, at 10 fps and a low bitrate, for one second; when the layers return, WebRTC measures the line again. A share whose line turns out to be too slow then switches its full layer off and stays at a smooth 720p (it keeps that size, `maintain-resolution`), and tries again after 5, 10, 20 seconds and so on, up to every 2 minutes. A camera leaves the choice of layers to WebRTC and tries again after 4, 6, 9 seconds and so on, up to every minute. Browsers that do not report the estimate (Firefox) are left alone.
- *Viewer* (`remoteVideoRecovery.ts`; shares and cameras): the server sends the full layer again only after its own probing has found room for all of it, which took 20 to over 46 seconds after a dip of 4 seconds. The client reads the size of the picture that arrives once a second. When it is smaller than what the tile should get for 4 seconds, the client asks the server to stop the video and send it again 0.3 seconds later (`UpdateTrackSettings`; the subscription and the last picture stay), which makes the server plan the line anew. On a line that is still weak this costs a freeze of about 3 seconds, so it waits 10 seconds, 1, 5 and then 10 minutes between tries. While only the sender's connection is reported as poor, a try costs the viewer nothing and comes every 6 to 20 seconds. When both connections are fine the sender sends a smaller picture on purpose, and it stops after four tries. The sizes in LiveKit's track info are not used alone: they follow the first pictures, which are small while the line is being measured.
- While a picture is lowered and LiveKit reports a poor connection, the tile says whose connection is weak.

Measured with a local LiveKit 1.14.1 and artificial line limits (software H.264, Linux Chromium): after a 4 second dip of the viewer's line to 2 Mbit/s the share was back at 1080p after 5 seconds; after 15 seconds at 0.5 to 1 Mbit/s a portrait phone camera was back in full after 3 seconds (viewer's line) and 9 seconds (sender's line); with an upload of 2 Mbit/s a 1080p share became a smooth 720p within 10 seconds. A viewer at 3 Mbit/s holds 720p; at 2 Mbit/s too, with short freezes when the server probes the line.

VP9 sends one `L1T3` stream per layer (VP9 simulcast, LiveKit server 1.13.7 or later); where the browser (Safari) or the server cannot, `livekit-client` sends a single `L1T3` stream. H.264 and VP9 shares keep VP8 as a backup codec, which LiveKit publishes only while a viewer that cannot decode the main codec (such as a Chromium build without H.264) watches. For H.264 the backup runs next to the hardware stream (`BackupCodecPolicy.SIMULCAST`), so the other viewers keep H.264; a software VP9 share lets LiveKit move everyone to the cheaper VP8 instead (the default policy). Remote LiveKit video tracks are rendered through `RemoteVideoTrack.attach()` so adaptive stream can pause them from the element's visibility. Incompatible runtimes retain the VP8 path. The local preview uses a separate `MediaStream` wrapper around the capture tracks, so entering or leaving fullscreen never rebinds or restarts the published capture. The preview shows the capture at its own frame rate, so the sharer can judge how smooth the stream is. Each preview frame makes the browser draw the window again, so the sharer can pause that preview to save local resources: the preview element is removed, the tile says the stream is still running, and the published track is not touched. Every share starts with the preview off, saying it is off to save resources, with Show preview: drawing it costs CPU next to a game, and in an entire-screen share the preview sits on the shared screen, so it would appear in the share again and again (a mirror) and keep the encoder at full bitrate even on a still desktop. While the preview is off, the tile reads the frame size from the capture track (`getSettings()`), so it still warns that viewers see no picture when a minimized window gives placeholder frames. On Windows a minimized window usually keeps its size and repeats its last picture once a second instead, just like a window that stands still. `components/streamFreeze.ts` therefore reports a still picture to the sharer and the viewers only when a window moved without a break for 10 seconds, as games do, and then drops to that one frame a second; no frames at all is a connection problem and is not reported as this. A share of a single window is published under the track name `window`, so viewers do not get the notice for an entire screen. Voxpery's window is not excluded from capture, so a user can still show it on purpose. The choice belongs to the capture track, so it survives the stream refreshes the hook does (such as turning the camera on) and the next share decides afresh.

### Content Hints

- **Screen share**: `contentHint = 'motion'` and `maintain-framerate` degradation in every quality, for screens, windows, tabs and games alike. The capture is asked for the quality's size and frame rate from the start. On Windows, Chromium browsers and the desktop app ask for 75 fps in the 60 fps qualities, while the encoder still sends at most 60: Chromium waits between captures on the Windows timer, and with its 15.6 ms ticks a request for 60 was measured to deliver 32 fps. The Windows desktop app also starts WebView2 with the WebRTC field trial `WebRTC-FrameDropper/Disabled/` (`WEBVIEW2_ARGS` in `apps/desktop/src-tauri/src/main.rs`): WebRTC does not trust the rate control of graphics card encoders, so after a sudden, detailed scene it used to drop both layers to 2-3 fps for several seconds, and on a slow line it held the full layer near 20 fps. A web page cannot set this, so in a browser `src/webrtc/screenShareFrameDrops.ts` compares captured and encoded frames four times a second and, when the full layer loses over 40 % of them, moves its frame rate limit by one (60 to 59 and back): new sender parameters make WebRTC start the frame dropper afresh. Measured in Edge with a scene that changes suddenly: no second below 38 fps instead of 2 fps for a second or two at every change; on a 4 Mbit/s line 2 of 21 seconds stayed below 30 fps instead of 7 of 28. It does nothing while the computer is too slow or WebRTC has switched the full layer off for a slow line. When the H.264 check falls back to VP9, Auto drops the capture and the sender to 30 fps before the share is published again.
- **Screen-share audio**: `contentHint = 'music'`, stereo 128 kbps Opus, continuous transmission (`dtx = false`), and RED packet-loss resilience preserve system, game, and music audio independently from the mono speech microphone profile.
- **Camera video**: `contentHint = 'motion'` (optimizes for movement), 720p30 with LiveKit's 360p and 180p simulcast layers. The camera picks its codec like a screen share: H.264 where the graphics card encodes it (Chromium encodes the 180p layer in software next to the hardware ones and still reports the encoder as power efficient), otherwise VP8 as before; a software H.264 encoder switches the camera to VP8 once and is remembered apart from shares, since a graphics card that runs out of encoder sessions for one may still have enough for the other. H.264 cameras keep a VP8 backup for viewers that cannot decode H.264. On mobile devices with more than one camera, the local preview exposes a front/rear switch that restarts the existing published LiveKit video track in place. Devices with only one available camera do not show the control.
- A share is not published without a live video track. A missing system/tab audio track is treated as an intentional silent share; capture or publication failures still surface as errors. System-audio availability is determined by the operating system, browser/runtime, selected share surface, and the picker audio option rather than the GPU vendor.
- Display capture requests selected-window audio for window shares, excludes Voxpery's own call playback and browser surface where supported, and lets the native picker expose broader system-audio capture only for surfaces where the runtime supports it. Voxpery never substitutes whole-system audio when selected-window audio is unavailable.
- Publishing is rollback-safe: if any selected screen track fails to publish, already-published tracks from that attempt are unpublished and the local capture is stopped.
- Opt-in voice diagnostics record requested and actual capture resolution/FPS, constraint application, screen-audio sample rate/channel count/content hint/publish profile, codec/scalability mode, simulcast state, the encoder check (`encoder`, `codecFallbackFrom`), outbound video resolution/FPS/bitrate/packet/quality-limitation samples with the encoder name and `powerEfficientEncoder`, and actual screen-audio Opus bitrate/channel/packet samples without device identifiers.
- Screen audio requests echo cancellation, noise suppression, and automatic gain control off, keeping the music/game source separate from microphone speech enhancement. Actual `getSettings()` values (including own-audio restriction/local playback) are recorded; unsupported settings remain unknown. This capture contract is not proof that it caused or resolved a reported volume dip.
- With diagnostics enabled, an active screen-audio publication/subscription is sampled every 500 ms instead of the normal steady 2.5 seconds. `screenAudioHistory` keeps at most 240 samples from the last 60 seconds in memory: capture-source energy, source-matched receiver energy/loss/jitter/concealment, and interval RMS derived from energy deltas, not lifetime averages. Missing/reset counters remain unknown. `screenAudioPlayback` records only element volume/mute/pause/readiness and track enable/mute flags. Stream slots are anonymous and may change when publications change; track/participant identifiers, media, tokens and SDP are not exported or uploaded.
- When diagnostics are enabled, the same history also includes short-lived `capture-pcm` and `receive-pcm` Web Audio RMS/minimum-level samples with a stream epoch and context state. The analyzer is connected through a zero-gain node, never records PCM, never replaces the track, and never creates an audible second output. Suspended/ended tracks remain unknown rather than being reported as silence.
- Compare sender and viewer samples from the same steady music/game source with synchronized clocks, mic on/off and speaking/silent, system/tab capture, and browser/desktop pairs. A sender's normal local playback does not prove normal captured energy. Source-matching may be unavailable on some runtimes; missing diagnostics are not zero loss or silence. Two-user acceptance remains necessary before claiming shared-audio dips fixed.

### Remote Viewing Controls

- Remote camera tiles can be hidden per viewer without leaving the voice channel.
- Cameras fill their 16:9 tile. An enlarged portrait camera (a phone) is shown whole instead, with bars at the sides, and follows the phone being turned.
- Everyone sees who enlarged a camera, in the same Watching box as for a share. Receiving a camera does not count as watching it, since everyone does.
- A remote screen share appears first as a card that says who is sharing, large above the people. `Watch stream` subscribes that viewer to both `ScreenShare` and `ScreenShareAudio`; `Stop watching` unsubscribes both while leaving microphone audio untouched.
- Viewer subscription state is local to the current voice session, survives visibility changes and LiveKit reconnects, and resets when the share ends, the participant disconnects, or the viewer leaves voice. The app also broadcasts that explicit watch decision as short-lived voice presence so the publisher and other channel participants can see compact viewer avatars without receiving screen media themselves.
- A watched stream gets its video element at once, with `Connecting to stream` and `Stop watching` over it until the picture arrives; cameras are attached the same way, unseen. The element cannot wait for the picture: adaptive stream asks the server for a video only while an element shows it, so a stream whose first packets were lost would never start (`e2e/stream-connecting.spec.ts`). If there is no picture after 8 seconds, `remoteScreenWatchdog.ts` renews the subscription once; 6 seconds later the tile says that the picture is not arriving and offers `Try again`. The wait does not run while Voxpery itself asks for no picture (hidden page, tile off screen, reconnecting).
- A share that ends and is published again within 5 seconds, as when its codec changes, keeps its viewers (`SCREEN_REPUBLISH_GRACE_MS`).
- Unwatched shares produce no incoming screen video or shared-audio traffic. LiveKit subscribes to every new track by itself (`autoSubscribe`), so that subscription is withdrawn as soon as the share is published, even while it is still pending (`isDesired`, not `isSubscribed`). Hiding Voxpery pauses watched screen video, while watched shared audio remains subscribed so background playback does not cut out.
- `User Volume` controls only the participant's `Track.Source.Microphone` audio from 0-200%. Values above 100% use a per-user Web Audio gain and limiter path instead of being clamped by `HTMLMediaElement.volume`.
- `Stream Volume` and stream mute control only `Track.Source.ScreenShareAudio` from 0-100%. Voice and stream values, mute restore values, and persisted keys are independent, so changing one source never unmutes or changes the other.
- Global output volume remains a top-level playback control for both sources without rewriting either per-source preference. Deafen suppresses remote microphone playback only; watched screen-share audio remains controlled by its independent stream volume and mute state.
- The stream tile shows that volume button and slider only while the watched stream has a live screen-share audio track, so a silent share has none; they appear when stream sound arrives and go away when its track ends.
- When the Voxpery window is hidden or minimized, camera and watched screen video subscriptions pause while microphone and explicitly watched screen-share audio continue. Video resumes when the app becomes visible, without replaying media-start cues. WebView2 does not detect a minimized or tray-hidden window by itself, so the Windows desktop app reports it (`webview_visibility.rs`).
- Returning from the native screen picker, restoring the app, or refocusing Voxpery reasserts the configured output device, volume, and remote playback without changing per-user volume settings.
- Existing remote microphone publications are hydrated by LiveKit as part of the room join, independent of participant join order, and remain subscribed in foreground and background. Selective rules then unsubscribe only unwatched screen shares and hidden video. Failed subscriptions are retried, missing subscribed tracks are reconciled after LiveKit reconnect, ended tracks are removed immediately, and replacement tracks supersede stale tracks from the same logical source.
- Speaking indicators monitor microphone tracks only; screen-share audio cannot incorrectly keep a participant marked as speaking.

### Voice Event Cues

- Join, leave, mute, deafen, camera, and screen-share events use one shared synthesized cue catalog across LiveKit and the legacy WebRTC fallback.
- Camera start and stop confirmations are local to the member changing their camera. Remote participants see camera state without receiving a channel-wide camera cue.
- Screen-share start and stop cues are heard by members already in the voice channel. Existing shares remain silent during initial room hydration, subscription resume, and local hide/show actions.
- Screen-share stop is suppressed when the publisher disconnects so the normal leave cue remains the single channel departure sound.
- Viewer watch and stop-watching actions are silent; channel-wide screen-share cues describe only publisher start and stop events.
- Camera confirmations use short high-frequency shutter-like clicks; screen-share confirmations use sustained digital chords so neither resembles voice join or leave cues, and all cues respect the existing notification-sounds preference.

## Camera

- **Resolution**: 1920x1080 @ 30fps max (configurable)
- **Bitrate**: 3 Mbps (adaptive)
- Published to `Track.Source.Camera`

## Troubleshooting

### No audio from remote peers

1. Check `audio.muted` is `false` (deafen off)
2. Verify `audio.srcObject` is set
3. Check browser console for `play()` errors (autoplay policy)
4. Ensure LiveKit SFU is reachable (check Room state)

### Audio cutting out (5+ users)

- **Fixed**: AudioContext pool (v1.1) - remote monitors share one context
- If still occurring: check browser console for `AudioContext` errors

### Voice not syncing after reconnect

- **Fixed**: WS reconnect resync (v1.1) - `JoinVoice` re-sent on WS reconnect
- If persisting: check backend logs for voice_sessions cleanup race

### Mic not detected

1. Check browser permissions (allow microphone)
2. Verify device in OS settings
3. Try another browser (Firefox, Chrome, Edge)
4. Linux desktop: the app runs on Chromium (CEF), which includes WebRTC, and grants microphone and camera to its own origin. If voice fails, confirm the installed package is the CEF build (it bundles `libcef.so` under `/usr/share/`) and that PipeWire/portal services are running; an older WebKitGTK build reports "Voice not supported here". If APIs exist but capture fails, compare `getUserMedia({ audio: true })` in a browser on the same host and collect WebKitGTK/PipeWire logs. A working browser or portal services alone do not prove desktop voice works. See `DESKTOP_RELEASE_HARDENING.md` for pending runtime and package acceptance.

### Mic, camera, or screen-recording permission denied on desktop

1. Open User Settings -> Voice & Microphone.
2. On Windows or macOS, click `Open settings` when microphone access is blocked, then allow Voxpery or desktop apps to use the microphone in OS privacy settings. On Linux, retry access and respond to the native Voxpery prompt.
3. For camera denial, open the OS camera privacy settings, allow Voxpery or desktop apps to use the camera, then retry the camera toggle.
4. On macOS, allow Voxpery under Privacy & Security -> Screen & System Audio Recording before retrying screen share.
5. Restart Voxpery if the OS requires a restart before WebView permissions refresh.
6. Return to Voxpery and click `Retry mic access`, retry the camera action, or start screen share again.

The macOS application bundle declares microphone, camera, screen-recording, and shared-audio usage descriptions. Its code-signing entitlements allow microphone and camera capture. These files are release-validated so a desktop build cannot silently lose its native permission registration.

### Voice quality diagnostics

The active call bar shows a compact voice quality indicator while connected. The indicator combines a colored Wi-Fi icon with the current ping so users can understand call health at a glance. The visible chip color follows the visible ping value, while internal diagnostics can still classify the call as good, fair, poor, or measuring from ping, packet loss, and jitter.

- Web and desktop use the same source policy: backend WebSocket RTT is the initial fallback, then the transport-selected ICE candidate-pair RTT becomes authoritative after a short stable sample window.
- Candidate-pair, nominated-pair, and RTCP RTT values are fallback tiers rather than a mixed sample pool. Stale samples and values from a previous voice channel are discarded; the UI shows a measuring state until a current source is available.

- Poor internal quality means latency, packet loss, or jitter crossed the diagnostic threshold.
- Reconnecting state shows a short warning and keeps the user in the channel while LiveKit/WebSocket state resyncs.
- Poor internal quality does not show a proactive toast on its own; the compact indicator should stay calm unless the room is reconnecting.
- Missing LiveKit configuration returns `FEATURE_DISABLED` from the token endpoint so the client can show a clear "voice service unavailable" message instead of a generic join failure.
- Each explicit failed join retry reports its connection error again, even if an earlier identical toast was dismissed. The toast store merges identical notifications that are still visible; passive hook updates do not duplicate the same attempt's error. Repeated notification delivery does not imply that the underlying connection has recovered.
- A disconnected application WebSocket shows `Voice service reconnecting`. An HTTP transport failure while preparing voice shows `Voice server unreachable`; these are distinct from LiveKit room signaling and media failures.
- The join guard reads the current socket store after microphone preflight, not a render snapshot captured before a native permission wait. A disconnected active session can resume one connection attempt on explicit join; CONNECTING sockets are not duplicated and offline joins still fail. Logout and authentication-expired sockets cannot restart through this path.

When debugging a production voice report, capture:

1. The call bar ping color and visible ping.
2. Whether the room was connected, connecting, or reconnecting.
3. Enable temporary diagnostics with `localStorage.setItem("voxperyVoiceDiagnostics", "1")`, reload, then inspect `window.__VOXPERY_VOICE_DIAGNOSTICS__` from DevTools after joining voice; it should show `rnnoiseStatus: "ready"`, the active profile, suppression tuning, and whether aggressive isolation is active. During screen share, `screenShare` shows audio sample rate/channel count and the stereo music publish profile, `screenShareOutbound` shows actual video quality, and `screenShareAudioOutbound` shows actual Opus bitrate/channel/packet signals.
4. Whether the user recently changed microphone, camera, VPN, firewall, or network.

### Voice cues

- Join and leave cues are intentionally different so members can identify someone entering or leaving without watching the channel list.
- Join uses a short rising three-note motif.
- Leave uses a lower descending two-note motif.
- Camera start and stop cues are local confirmations for the member controlling their camera.
- Remote screen-share start and stop use their own cues so members can tell when a broadcast begins or ends.
- Existing remote screen shares do not play a start cue when joining a channel; cues only play for shares that start while the user is already present.
- Hiding, showing, pausing, or resubscribing remote media does not replay broadcast cues.
- Mute, unmute, deafen, and undeafen keep shorter local-only cues.

### Echo or feedback

- **Browser echo cancellation**: Enabled by default (`echoCancellation: true`)
- If echo persists: user needs headphones (speaker output feeding back into mic)

## Performance

- **Bandwidth**: a talking microphone sends about 90 kbit/s: Opus at 48 kbit/s plus RED, which sends the previous audio again to cover lost packets. Someone hearing four people talk at once received about 256 kbit/s. Measured on 2026-12-25 with v1.0.0 set to 48 kbit/s, Chromium on Linux and a local LiveKit 1.14.1. A deafened person downloads no voices.
- **Server CPU**: LiveKit forwards audio and video without decoding them. It peaked at about 10% of a core with five people in voice on 2026-11-21; see [Resource Usage](RESOURCE_USAGE.md).
- **Latency and room size**: not measured yet. Latency depends mostly on the distance to the server.

## Release Validation

### Measuring Voice Join Latency

Enable `localStorage.setItem('voxperyVoiceDiagnostics', '1')` before joining, then inspect `window.__VOXPERY_VOICE_DIAGNOSTICS__.joinTiming`. It reports microphone acquisition (including the permission prompt), processing setup, token request, TURN preparation, LiveKit connection, publication, total milliseconds, and the final outcome. While a join runs, `outcome` is `joining` and `pendingStage` names the stage it is waiting for; a failed join records that stage as `failedStage`, so a join that hangs still shows where it stopped. Preflight timing follows the captured stream into the join attempt without storing device identifiers, room IDs, or tokens. Diagnostics remain opt-in and local.

Collect repeated cold and warm joins on the actual web and desktop clients before optimizing a stage. Automated timing tests validate accounting, not production latency; no voice-join speedup is claimed without real-device measurements.

Run `docs/VOICE_RELEASE_SMOKE_TEST.md` for every release candidate that changes voice, LiveKit/WebRTC, camera, screen sharing, audio settings, service worker caching, desktop runtime, or build output.

Run `docs/VOICE_SUPPRESSION_SMOKE_TEST.md` in addition when a release changes suppression, CSP, service workers, build output, or production deployment config. The suppression smoke test is intentionally stricter because RNNoise readiness and production CSP parity are release-critical for voice quality.

Run `docs/VOICE_QUALITY_BENCHMARK.md` before changing voice codec, bitrate, capture constraints, suppression tuning, VAD/gate thresholds, input gain, or LiveKit publish options. The benchmark compares Voxpery against a reference call such as Discord with the same device, room, and network so voice tuning is based on repeatable observations instead of memory.
