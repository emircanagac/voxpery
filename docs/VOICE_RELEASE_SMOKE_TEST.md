# Voice Release Smoke Test

Use this checklist for every release candidate that touches voice, LiveKit/WebRTC, audio settings, camera, screen sharing, service worker caching, CSP, desktop runtime, or release build output.

The goal is to verify the real user path, not every implementation detail. Run this after automated checks are green.

## Setup

- Use two accounts in the same server.
- Test web first. Test desktop too when desktop artifacts or desktop config changed.
- Use a real microphone and speaker/headset.
- Keep one user as the sender and one as the receiver for media and noise checks.

## 1. Join, Controls, and Cues

- [ ] At normal listening volume, distinguish the short rising/falling three-note room melodies, microphone taps, spaced deafen pulses, bright camera bells, and screen-share chord confirmations without looking at the controls. Each cue is at most 400 ms; compare on/off pairs without repeated clicking or clipping. Microphone/deafen confirmations must remain noticeable on both speakers and headphones without raising the approved room/media cue levels.
- [ ] Participant rows match call controls: self-mute/deafen indicators are red, active camera/sharing indicators are green, and server-enforced restrictions retain their warning color and explicit labels. Deafen shows both microphone and headphone indicators. Check all four indicators together with long names on desktop and compact sidebars in dark/light themes; no horizontal overflow occurs.
- [ ] Disable sound effects and repeat join/leave, mute/deafen, camera, and screen-share actions: confirmations remain silent without disabling voice/media playback. Re-enable effects and verify one confirmation per successful transition; failed or cancelled media capture must not sound like success.
- [ ] Eligible DM, mention and channel-message notifications use the same short double-tap sound, distinguishable from voice and camera controls. Existing muted-channel/server notification rules, do-not-disturb and disabled sound effects remain respected; active-conversation messages do not gain new notification sounds.
- [ ] User A joins a voice channel and User B sees A in the channel list.
- [ ] User B joins the same voice channel and both users hear the join cue.
- [ ] Repeat two-way microphone transmission with Firefox as the first participant and Chromium as the second, then reverse the join order and repeat with the desktop app. Every receiver hears every sender while the speaking indicator is active and RNNoise remains available on each browser.
- [ ] At the default per-user voice level, Firefox-to-Chromium and Chromium-to-Firefox audio use stable native playback. Raising one user's voice above 100% enables amplification without changing screen-share volume or interrupting any other participant. With that volume saved, close the browser or app, open it again and join: the person is heard from their first word in the first channel.
- [ ] Mute/unmute changes local mic state and does not disconnect the room.
- [ ] The configured mute shortcut toggles the microphone while the web tab is focused.
- [ ] Assign different supported microphone shortcuts (for example F9, a single letter and a modifier combination). Each toggles the microphone during a call without being hardcoded, and does nothing outside one. Text-input typing, key repeat, push-to-talk conflicts, joining and deafen do not unmute unexpectedly. Desktop global events follow the same preference path; native registration still needs a real desktop check.
- [ ] A deafen shortcut turns the sound and the microphone off; pressing it again restores both as they were (a microphone muted before stays muted). It works in other programs in the desktop app and does nothing outside voice. A key of mute or push-to-talk is refused.
- [ ] At 320px and 390px the call controls are at least 36x40px with unchanged icon sizes and a stable outer footer. All of them fit without overlapping the account avatar or one another; the channel name shortens first, and holding it shows the ping.
- [ ] Outside voice there are no microphone, headphone, camera or leave buttons. With people in voice in several servers, Servers, Friends and DMs show join cards (friends' channels first, muted servers missing) that follow people joining and leaving; "+N" lists the rest. With nobody in voice the last used channel is offered. No microphone prompt appears before Join.
- [ ] The crossed microphone beside Join: a second participant hears nothing from the first moment and sees the user muted; after leaving, a plain Join has the microphone as it was before. Leaving while deafened and joining again stays deafened.
- [ ] The join cards and the call box stay centered in the bottom row in dark/light themes and on desktop/mobile, without changing its height; hovering the channel name shows the ping without changing the box's width.
- [ ] A single mute key such as `F` works outside text inputs without firing while typing; mouse buttons cannot be assigned. Rebinding push-to-talk to the same key is rejected.
- [ ] A new/default user joins with the operating system's current default microphone and speaker.
- [ ] A valid custom microphone and speaker remain selected after reload and voice rejoin.
- [ ] After a selected custom microphone or speaker is disconnected, the next capture/playback attempt silently uses the system default and Voice Settings shows `Windows Default`.
- [ ] While already joined, unplugging the active microphone or changing the operating-system default input recovers capture without leaving/rejoining and without removing the existing LiveKit microphone publication first.
- [ ] In desktop builds, the configured mute shortcut also works while Voxpery is unfocused, minimized, or running in the tray.
- [ ] On Windows, on a dark and a light taskbar and with the window in the tray, the tray icon shows a teal ring in voice, a filled teal circle while speaking, a red ring with a line with the microphone off and a filled red circle when deafened; it goes back to the plain fox after leaving and after the connection is lost, and the unread dot stays on top. The tooltip names the channel.
- [ ] While in voice the tray menu shows the channel, Mute microphone, Deafen and Leave voice; each works with the window in the tray and its check mark matches the window. The rows are gone after leaving, and a mute by a moderator cannot be switched off there.
- [ ] On Windows, an unread message puts a dot on the taskbar button, and reading it removes the dot.
- [ ] On a clean macOS install, the first voice join prompts for microphone access and Voxpery appears in Privacy & Security -> Microphone after the decision.
- [ ] Rebinding or clearing the mute shortcut takes effect immediately; a conflicting desktop shortcut shows an error without losing the previous working binding.
- [ ] Deafen stops remote microphone playback and restores it when disabled; watched screen-share audio continues at its independent stream volume.
- [ ] While deafened, reconnect a participant and subscribe to a newly arriving microphone track; no voice leaks before or after the track appears, while watched screen-share audio continues.
- [ ] On web and desktop, voice ping starts in the measuring state, uses a real backend WebSocket RTT while RTC settles, and switches to the selected ICE path only after stable samples; joining another channel or reconnecting never flashes a stale or implausible `1 ms` value.
- [ ] With opt-in voice diagnostics enabled, record repeated cold and warm join timings on real web and desktop clients. Compare microphone, processing, token, TURN, connection, and publication stages; do not claim a speedup from diagnostic-only changes.
- [ ] User B leaves and User A hears a leave cue that is clearly different from the join cue.
- [ ] With both users in voice, briefly interrupt B's network and restore it within three seconds: A hears no leave/rejoin cue. Keep B disconnected longer than three seconds: A hears one delayed leave cue and one join cue when B returns. An explicit leave still sounds immediately. Repeat while A's own room reconnects; snapshot rebuilds must remain silent.
- [ ] Rejoining the same channel does not leave duplicate participants or stale voice controls.
- [ ] With 3-5 members in one channel, every member can hear every other microphone; reconnecting one member restores all expected subscriptions without duplicate or missing audio.
- [ ] If Web Audio processing is unavailable for one remote source, that participant remains audible through direct `MediaStream` playback and the other participants remain unaffected.

The cue catalog is synthesized locally in `apps/web/src/audioCues.ts`, with no downloaded samples or runtime asset requests. From `apps/web`, run `node scripts/render-voice-cues.mjs` to render preview WAVs and validate output duration, non-silence, headroom, unique waveforms, and a settled tail using Chromium's OfflineAudioContext. Output is under ignored `test-results/voice-cues`; an explicit output directory may be supplied. The paired previews play join then leave, mute then unmute, deafen then undeafen, and camera/share start then stop. Render checks do not replace the listening acceptance above.

The renderer also validates the shared catalog in `apps/web/src/notificationSound.ts` and writes `message.wav`, for eleven total event profiles. Listen to that preview beside the voice-control pairs to confirm the notification is recognizable but not confused with camera or mute/deafen events.

## 2. Reconnect and Revocation

- [ ] On the reported physical Android device/browser, keep a second real participant listening, switch to another app for 10 seconds and 2 minutes, then return. Record OS/browser/device and distinguish LiveKit disconnect, microphone interruption, and application WebSocket loss. Repeat with screen lock and installed PWA if used; do not claim uninterrupted background capture from an emulated viewport.
- [ ] After return, a still-connected call resumes two-way audio without leaving/rejoining. If autoplay requires a gesture, the voice error is visible and tapping a voice control retries. If LiveKit disconnected finally, the UI shows no active call and explicit rejoin works.
- [ ] Repeat background/return with self-mute, self-deafen, server-mute, and server-deafen separately. Capture recovery never clears any restriction. Leaving, changing rooms, logging out, or moderator removal while recovery is pending does not revive a stale microphone or room.
- [ ] Keep LiveKit active while application WebSocket retries are exhausted by a controlled interruption, then restore network/foreground. The socket and voice presence recover without duplicate participants; expired sessions and logout never reconnect automatically.

- [ ] Refresh the web app while joined to voice; the app either restores/resyncs cleanly or leaves with an understandable state.
- [ ] Briefly interrupt WebSocket connectivity if possible; voice state resyncs after reconnect.
- [ ] Kick, ban, moderator disconnect, or removing `Connect to Voice` removes the affected user from the active room promptly.
- [ ] The removed user cannot keep listening through an existing LiveKit session.
- [ ] Give a non-owner moderator a custom Full admin role. Mute, deafen, disconnect, and move controls appear for other voice members, including equal/higher roles and the server owner; self-moderation controls remain hidden.
- [ ] With two real clients, move a lower member to another voice channel. The target leaves the source, joins the destination, the moderator receives success, and the audit entry appears only after the destination is connected.
- [ ] Repeat the move with the target browser tab unfocused and in the background. The target changes rooms without clicking the tab or receiving a new microphone prompt, the moderator receives one success result, and exactly one audit entry is written after destination verification.
- [ ] Repeat while the target disconnects, changes channel independently, or cannot join the destination. The moderator receives failure and no successful move audit entry is written.
- [ ] Reconnect the target WebSocket while a move is pending. The request is replayed and completes at most once without duplicate audit entries.
- [ ] Server-mute and server-deafen a member, then have them leave/rejoin, switch voice channels in the same server, and reconnect. Restrictions remain until an authorized moderator clears them; personal mute/deafen remains independent.

## 3. Camera

- [ ] User A starts camera; User B sees the camera tile.
- [ ] User A hears the local camera-start cue; User B does not hear a channel-wide camera cue.
- [ ] User B hides the remote camera tile and can show it again.
- [ ] User A hears the local camera-stop cue; User B does not hear a channel-wide camera cue.
- [ ] Starting camera again plays one local camera-start cue for User A.
- [ ] Switching from voice to a text channel and back keeps camera UI stable.
- [ ] On a real mobile device with front and rear cameras, User A can switch both directions from the local preview without leaving voice or restarting the remote camera tile; one-camera devices do not show the switch control.

## 4. Screen Share

- [ ] The share button opens the system's screen and window picker at once, with no Voxpery dialog; cancelling the picker leaves no share and no error.
- [ ] A share starts in `Auto`: 1080p 60 fps within 8 Mbit/s on a Windows or macOS publisher with a graphics card (H.264), 1080p 30 fps with a software encoder, for an entire screen, a window and a game alike.
- [ ] The sharer's tile menu switches between `Auto`, `Games and video` (1080p 60), `Text and work` (1080p 30) and `Slow connection` (720p 60) without restarting the share (viewers keep watching), diagnostics show the new requested size and frame rate, and the choice is still selected on the next share.
- [ ] Shares stay motion-first under load: frame pacing remains smooth while the resolution drops.
- [ ] While sharing a game at 1080p 60 fps on a Windows computer with a graphics card, the 720p layer costs no more than a few frames in the game and the share stays near 60 fps (compare with v1.0.0).
- [ ] User B's connection is limited to 3 Mbit/s for 15 seconds: the share goes to 720p, never lower, the tile says the connection is weak, and full quality is back within 10 seconds after the limit ends.
- [ ] A Windows or macOS publisher with a graphics card reports `codec: h264`, `encoder: hardware` and `powerEfficientEncoder: true` with two layers (full picture and 720p); Linux desktop and Firefox report `codec: vp9` (or `vp8`); a machine without hardware H.264 switches once to `codec: vp9` (`codecFallbackFrom: h264`). A viewer that cannot decode H.264 still sees the share (VP8 backup).
- [ ] On the same Windows or macOS machine the camera's `outbound-rtp` reports H.264 with `powerEfficientEncoder: true` in three layers (720p, 360p, 180p), and viewers on every platform see the camera.
- [ ] Resizing and fullscreening User B's remote share tile upgrades the received adaptive layer without restarting the share.
- [ ] User A starts screen share; User B sees `<name> is sharing their screen` but receives no screen video or shared-audio traffic before choosing `Watch stream`.
- [ ] User B chooses `Watch stream`; both `ScreenShare` and `ScreenShareAudio` subscribe, while User A's microphone remains continuously audible.
- [ ] While User B watches a stream, hiding/minimizing Voxpery pauses screen video but keeps screen-share audio continuous; restoring the app resumes video without an audio gap or replayed media cue.
- [ ] Shared system, game, and music audio remains stereo and continuous without speech-style gating; diagnostics report `musicHighQualityStereo`, 128 kbps, `forceStereo: true`, `dtx: false`, and `red: true`.
- [ ] On a freshly installed or updated Tauri build, two users hear each other immediately after joining, then while User B watches User A's shared-audio stream, User B speaks and stops at least five times immediately after playback begins; the stream and all remote microphones remain simultaneously audible without startup ducking, gaps, output-device changes, or playback restarts. Repeat with at least five participants on web and desktop.
- [ ] Sharing a source/platform that provides no audio still publishes video without a misleading warning toast.
- [ ] With opt-in diagnostics enabled, requested and actual capture resolution/FPS, audio sample rate/channel count/content hint/publication profile, simulcast, outbound video bitrate/FPS, actual screen-audio Opus bitrate/channels/packets, packet loss, and quality limitation reason are present without device identifiers.
- [ ] Under constrained bandwidth, screen share remains watchable by stepping down to a lower simulcast layer instead of freezing on a single high-quality layer.
- [ ] On a clean macOS install, starting screen share prompts for Screen & System Audio Recording access and Voxpery appears in that Privacy & Security list.
- [ ] On macOS, opening and closing the native share picker does not lower remote microphone audio; the same level continues without clicking Voxpery again.
- [ ] User B hears the screen-start cue only once for the screen video track.
- [ ] Sharing screen audio does not play a duplicate start cue.
- [ ] User B chooses `Stop watching`; the screen tile returns to `<name> is sharing their screen` and its screen video/audio publications unsubscribe for that viewer.
- [ ] User A's normal microphone audio continues while User B is not watching the stream.
- [ ] User B mutes or lowers the screen-share volume; only screen-share audio changes and User A's normal microphone audio remains audible.
- [ ] A share without sound (for example from Linux or macOS, or with the picker's audio option off) shows User B no volume button or slider on the stream tile; a share with sound shows them.
- [ ] Per-user microphone volume stays within 0-200% and screen-share volume stays within 0-100%; repeated mute/unmute and boundary transitions do not cut out, clip, or change the selected output device.
- [ ] With stream audio muted at 0%, changing User Volume through 0/25/100/200% never unmutes the stream; with User Volume at 0%, changing Stream Volume through 0/25/100% never changes microphone playback.
- [ ] Voice and stream volume independence survives stop/watch, reconnect, reload, and desktop relaunch, including users with duplicate display names.
- [ ] User B chooses `Watch stream` again and screen video/audio return without replaying the publisher start cue.
- [ ] Minimizing or hiding User B's Voxpery window pauses incoming camera and watched screen video/audio traffic while microphone audio continues; restoring the window resumes only explicitly watched media without replaying start cues.
- [ ] User A repeatedly enters and leaves fullscreen on the local screen preview; capture stays live, no green/frozen frame appears, and User B's remote stream does not restart.
- [ ] User A stops screen share; User B hears the screen-stop cue once.
- [ ] User A leaves while sharing; User B hears the leave cue without an additional screen-stop cue.

## 5. Noise Suppression

Complete `docs/VOICE_SUPPRESSION_SMOKE_TEST.md` when this release touches audio processing, CSP, service workers, build output, or production deployment config.

Minimum quick check for other voice releases:

- [ ] Noise suppression is `On`.
- [ ] Normal speech remains intelligible.
- [ ] Keyboard, mouse, fan, breath, and clap transients do not consistently transmit as speech.
- [ ] Production diagnostics, when enabled, report `rnnoiseStatus: "ready"` for releases that touch suppression or production CSP.

## 6. Mobile Layout

- [ ] Voice bar fits narrow mobile width without horizontal overflow.
- [ ] Long channel names remain on one ellipsized header line; the composer shows attach, one expression picker entry point, and send without wrapping.
- [ ] Message actions open from one compact overflow menu and remain reachable without covering author or timestamp text.
- [ ] Camera and screen tiles do not overlap the composer, bottom voice bar, or member sheet.
- [ ] The mobile camera preview exposes a reachable front/rear switch only when a second camera is available.
- [ ] Remote media hide/show controls are reachable on mobile.
- [ ] Member sheet can be opened and closed while in voice.
- [ ] On a real Android or iOS browser, two-way microphone audio remains continuous while 3-5 users are connected; diagnostics report the mobile 48 kbps mono Opus profile and UI interaction or scrolling does not freeze direct remote playback.

## 7. Sign-off

- [ ] Web voice path passed.
- [ ] Desktop voice path passed when applicable.
- [ ] Mobile voice layout passed when applicable.
- [ ] Any skipped item has a reason recorded in the release notes or PR.
