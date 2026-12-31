# Release Smoke Test Checklist

## v0.3.1 Auth And Media Fixes

- [ ] Test browser and installed desktop client pairs against the same candidate revision. Verify restored sessions, bidirectional audible voice, screen/system audio and reconnect. Repeat input/single-instance and keyring/error recovery on the final package; earlier candidate results are not release sign-off.
- [ ] Confirm the production server `.env` contains the public `TURNSTILE_SITE_KEY` (or `VITE_TURNSTILE_SITE_KEY`) alongside `TURNSTILE_SECRET_KEY`; otherwise desktop browser registration refuses to start.
- [ ] Block the Cloudflare script: registration must show an error and Retry, not a blank area or enabled submit. Restore the connection and retry, then verify challenge expiry clears the token and Siteverify rejects absent/invalid responses.

- [ ] Install actual .deb/.rpm on clean GNOME/KDE Wayland/X11 targets. Inspect package runtime dependencies and both launchers; verify `com.voxpery` GTK ID, menu/taskbar/tray icons, scheme registration and Google callback to closed/running apps. Extracted-binary tests do not count as installation acceptance. Run `node --test .github/scripts/validate-linux-launchers.test.mjs` as a supplementary preflight regression.
- [ ] In the installed Linux app, verify WebRTC settings precede the first app document and required RTC APIs exist; two users must join and exchange microphone/screen media after permission approval. Test tray Show/Quit and close/autostart recovery through the taskbar with/without a tray host. A successful native compile does not close unsupported runtime or blank-menu reports.
- [ ] Desktop (Windows, Linux, macOS): Sign Up shows the same form as the web, solves the production-key CAPTCHA in the app (including retry/expiry) and signs in without opening a browser.
- [ ] Desktop Google sign-in and Google sign-up return to the app and bring its window forward (Linux KDE and GNOME, Windows, macOS). If the app does not open, "Use a sign-in code" with the code from the browser page signs in.
- [ ] In the browser registration form, submit a taken username, an invalid email and mismatched passwords: each must re-render the same form with an error, keep the username/email and legal selections, never echo a password, and still complete with corrected values.
- [ ] Reproduce shared game/music audio with diagnostics enabled on sender/viewer. Compare 500 ms interval energy, screen-only receiver loss/jitter/concealment, actual capture processing, and playback state across mic on/off and speaking/silent system/tab cases. Record whether dips persist; diagnostics/capture constraints alone are not a fix acceptance.

- [ ] At 320x568, 390x844, 960x600, and desktop sizes, Sign Up fields, CAPTCHA, both legal acknowledgements, and actions remain reachable without horizontal overflow. Both signup buttons stay disabled until acknowledgements load and are checked; Google does not require email/password fields or an email-signup CAPTCHA token.
- [ ] Start Google from Login and Sign Up with new and existing accounts on web and desktop. A new account without current acknowledgements reaches registration completion, records actual acceptance once, and returns to its intended route. Verify expired/replayed completion and PKCE code rejection; do not put secrets in screenshots/logs.
- [ ] Simulate metadata/save failure and a document/account change during a pending request. Retry retains valid selections but never unlocks stale account state; current accounts are not asked again.
- [ ] Hard-refresh an accepted account three times: each startup sends one `/api/auth/session` request, no separate `/me` or `/legal-consent` check, and no document-check loading screen. Missing/stale consent still blocks app data; a later server consent signal refreshes it. Test expired cookie, session outage/retry, stored profile hints, and late bootstrap success/401 after logout/account switch. Repeat secure-token startup and navigation in desktop.
- [ ] Deny microphone capture, change permission, and explicitly retry the same channel from sidebar and dock. Cancel/unmount during capture stops late tracks. Repeat on a real desktop runtime; the UI must not promise it can force a browser-blocked permission prompt.
- [ ] Two users share 16:9, 4:3, 21:9, and portrait content. Inspect all four edges in normal, focus, floating, and native fullscreen; camera behavior and video playback remain intact. Shared-audio volume dips are a separate unresolved gate.

Use this checklist for every production release candidate before tag/publish.

For releases that touch voice, WebRTC, LiveKit, service workers, build output, or audio settings, also complete `docs/VOICE_RELEASE_SMOKE_TEST.md`. If the release touches noise suppression, CSP, service workers, build output, or production deployment config, also complete `docs/VOICE_SUPPRESSION_SMOKE_TEST.md`.

## Release Candidate Info

### v1.2.0 preparation (not release sign-off)

Version metadata is prepared for `1.2.0`; this does not certify release readiness. Complete remaining planned improvements before recording the final candidate commit. Rebuild that exact commit with Docker and isolated test data, then test the real backend and UI at 1920x1080 plus narrow desktop/mobile regressions. Mocked browser tests are supplementary, not a substitute for this check.

Record real desktop smoke results, two-user voice/screen-share and moderation/reconnect checks, real-device mobile results, required CI/security/build results, and any platform limitations before publishing. Confirm that the glib 0.18 advisory (#242) still stays out of every shipped build (see `docs/DESKTOP_RELEASE_HARDENING.md`, Upstream issues tracked).

For the final tag build, verify Docker images `voxpery/voxpery-server:v1.2.0` and `voxpery/voxpery-web:v1.2.0`, the embedded web badge/build tag, desktop version `1.2.0`, the `Voxpery_1.2.0_x86_64.flatpak` asset, the `aur-voxpery-bin` artifact (version, .deb SHA-256 and `.omarchy/package.json`) (name and bundled metainfo version), and the release-generated updater `latest.json` version all agree. Scan both images (Docker Hub or `docker scout`) and record any remaining critical or high findings with a reason. Do not publish a placeholder updater manifest or tag unvalidated images as a release. Leave sign-off fields unchecked until the final candidate is tested.

### v1.5.1 checks

This release has no database migration and no new setting.

- [ ] voxpery.com `/version.json` reports `v1.5.1`, the header badge shows `v1.5.1`, and signed-in users stay signed in.
- [ ] In the installed desktop app set the volume of a friend to 200%, close the app from the tray, open it again and join a voice channel with them: they are heard from their first word and louder than at 100%. The same in Chrome.
- [ ] Mute and deafen in a call, alone and with others: pictures and names stay where they are.

### v1.5.0 checks

This release has no database migration and no new setting.

- [ ] voxpery.com `/version.json` reports `v1.5.0`, the header badge shows `v1.5.0`, and signed-in users stay signed in.
- [ ] In a call of two people, turn the network of one off for about 30 seconds: the call goes on, both hear each other without touching the microphone button, and a screen share that was watched comes back. Somebody who was muted stays muted.
- [ ] The installed desktop app updates from 1.4.0, and the links to the Terms, the Privacy Notice and the KVKK notice (sign-up form and Settings) open the website.
- [ ] Sign-up on the website and in the desktop app passes the CAPTCHA (its package was updated).
- [ ] "Edit channel" in the menu of a channel opens its settings, for a text and a voice channel.
- [ ] On the first Friday after the merge, Dependabot opens one pull request with the updates of every ecosystem.

### v1.4.0 checks

This release adds database migrations `080_user_sessions.sql` and `081_two_step_sign_in.sql`. Take a fresh database backup before the deploy; the release workflow also takes one. `TWO_STEP_SECRET_KEY` is a new optional setting: without it the server uses `JWT_SECRET` (see `docs/DEPLOYMENT.md`).

- [ ] Before the deploy: decide about `TWO_STEP_SECRET_KEY` while nobody uses two-step sign-in. Set now, it needs no care later; left out, set it to the old `JWT_SECRET` before that one is ever changed.
- [ ] voxpery.com `/version.json` reports `v1.4.0`, the header badge shows `v1.4.0`, and signed-in users stay signed in.
- [ ] Settings > Security lists this browser and the installed app by name. Signing one out closes it at once, and "Sign out all others" leaves only this device.
- [ ] Turn two-step sign-in on with a real authenticator app (Google Authenticator or 2FAS) by scanning the code. Sign in with the password, with Google in a browser, and with Google in the installed Windows app: each asks for the code. A recovery code works once.
- [ ] After the deploy, a signed-in account is asked once about the Privacy Notice and the KVKK notice of `2026-12-31`, not about the Terms (still `2026-12-24`), and not again after a reload or a new sign-in.
- [ ] An installed app of version 1.3.0 that signs in to an account with two-step sign-in says to update.
- [ ] In a call on a real phone, switch from Wi-Fi to mobile data, and turn the network off for about 30 seconds: the call box says "Reconnecting…" and the call goes on without joining again.
- [ ] A person removed from a call while their network is away does not come back into it.
- [ ] Real phones (Safari on iOS, Chrome on Android): the back button or gesture closes an open menu, emoji window or dialog first; "Add reaction" from the message menu opens the emoji window and keeps it open.
- [ ] From December 1 to January 15 the top bar has its decorations, and "Decorations" in Settings > Appearance turns them off.

### v1.3.0 checks

This release adds database migrations `078_role_color_format.sql` and `079_dm_group_events.sql`. Take a fresh database backup before the deploy; the release workflow also takes one.

- [ ] Before the deploy: the secret `SSH_HOST_FINGERPRINT` holds the ECDSA host key fingerprint of the deploy host (see `docs/DEPLOYMENT.md`). Without it the deploy stops before it connects.
- [ ] After the deploy: every container is healthy, `docker stats` shows memory well below each limit, and a file sent before the update still opens.
- [ ] A 50 MB file, a backup and a restore into a test database work with the new container limits.
- [ ] voxpery.com `/version.json` reports `v1.3.0`, the header badge shows `v1.3.0`, and signed-in users stay signed in.
- [ ] Update from 1.2.0 (installed Windows and macOS apps): the update downloads in the background, and both "Restart to update" and quitting from the tray install 1.3.0.
- [ ] Turn the Wi-Fi off without leaving the page: the "Connection lost" bar appears within about 45 seconds, and in a call the notice offers "Join again" once the network is back.
- [ ] Three accounts in a group: adding, leaving and removing show their lines for everyone, and the removed person gets the notice.
- [ ] A video filmed with a phone (iPhone `.mov`, Android `.mp4`) plays after sending, and the downloaded copy holds no place.
- [ ] Real phones (Safari on iOS, Chrome on Android): the "..." button does not cover text, and Voice settings offer no Push to Talk.
- [ ] Eight wrong passwords from one network do not stop a sign-in to the same account from another network.

### v1.2.0 checks

This release has no database migration.

- [ ] voxpery.com `/version.json` reports `v1.2.0` after the deploy, the header badge shows `v1.2.0`, and signed-in users stay signed in.
- [ ] Update from 1.1.0 (installed Windows and macOS apps): the update downloads in the background, and both "Restart to update" and quitting from the tray install 1.2.0.
- [ ] Cut the network for more than a minute during a call: the call ends with a notice, and "Join again" returns to the same channel.
- [ ] `@here` from a moderator reaches an open tab as a mention at once; `@all` and `@here` from a member without the permission notify nobody.
- [ ] A moderator deletes a member's message: the audit log names both and the channel, and shows no text.
- [ ] Two accounts with a shared server and a shared friend see both on the profile card and in the direct message; after a block the shared friend is gone.
- [ ] Real phones (Safari on iOS, Chrome on Android): two fingers still enlarge an open picture, roles move with the up and down buttons, and search results end above the message box.
- [ ] With a screen reader (NVDA or VoiceOver) the arrow keys in the message list read each message once, and Alt+M reaches the message box.

### v1.1.0 checks

This release adds database migrations `073_server_ownership_transfers.sql` to `077_user_blocks.sql`. Take a fresh database backup before the deploy; the release workflow also takes one.

- [ ] Before the deploy: `docker version` on the server reports Engine 25 or newer and `docker compose version` reports 2.23.1 or newer. Older versions refuse the new health checks and the stack does not start.
- [ ] Before the deploy: `ATTACHMENTS_TOTAL_QUOTA_BYTES` in the production `.env` leaves room for the database and its backups, because one file may now be 50 MB. An `.env` that sets `ATTACHMENTS_MAX_FILE_BYTES=10485760` keeps the old limit.
- [ ] voxpery.com `/version.json` reports `v1.1.0` after the deploy, the header badge shows `v1.1.0`, and the server starts without migration errors. Signed-in users stay signed in. Every container is healthy, and `docker stats` shows the idle stack using less CPU than v1.0.0.
- [ ] A 50 MB file arrives in a channel and a direct message through the public address, and a larger one is refused with a clear message.
- [ ] Update from 1.0.0 (installed Windows and macOS apps): the update downloads in the background, and both "Restart to update" and quitting from the tray install 1.1.0.
- [ ] Windows app: a stream opened in its own window stays above a full-screen window, and turning that off, resizing and closing it work. Stopping the share closes it.
- [ ] Windows app: the tray icon and menu, the taskbar dot, the deafen shortcut inside a game, and 20 shares with Alt+Tab after each stop (see `docs/VOICE_RELEASE_SMOKE_TEST.md`).
- [ ] A headset of the kind that lost words before (Logitech G435): with noise suppression on, speech stays clear while others talk.
- [ ] Two accounts, one blocks the other: direct messages and friend requests are refused, the blocked person's channel messages are folded and they are silent in voice. The blocked person sees no notice. Unblocking brings everything back.
- [ ] An invite limited to one person and 30 minutes admits one person and then says that it can no longer be used. The server's older link still works.
- [ ] The owner hands a server to a member: nothing changes until the member accepts, and then the roles of both are right.
- [ ] Real phones (Safari on iOS, Chrome on Android): a conversation fills the screen, the back button leads to the list, the chat of a voice channel opens over the call, and a video in a message plays.
- [ ] A verification and a password email look right in Gmail and Outlook, in English and Turkish.

### v1.0.0 checks

This release adds database migrations `070_turkish_message_search.sql`, `071_message_replies.sql` and `072_link_previews.sql`. Take a fresh database backup before the deploy. Link previews are on by default and need no new setting; `LINK_PREVIEWS_ENABLED=false` turns them off.

- [ ] voxpery.com `/version.json` reports `v1.0.0` after the deploy, the header badge shows `v1.0.0`, and the server starts without migration errors. Signed-in users stay signed in.
- [ ] The web and server images start on a new machine with a domain, following the README ("Public server with HTTPS"), and the first account can sign up without CAPTCHA keys.
- [ ] Desktop (Windows, installed release build): sharing the entire screen shows one bar, "Voxpery is sharing your screen", in the middle above the taskbar, and no "tauri.localhost" bar. Stop sharing ends the share and Hide only hides the bar. Stopping from the call, leaving the channel and closing the shared window also close it. Another account watching in full screen does not see the bar. A full-screen game keeps the keyboard and does not minimize when the bar appears. Check at 100% and 150% display scale, with a second display, and on Windows 10 if available.
- [ ] Desktop (Windows and macOS, installed release builds): with an update available, the app downloads it in the background; "Restart to update" installs it, and so does quitting from the tray.
- [ ] iPhone on iOS 27 or later (Safari): the screen share button shows in a call and another account sees the shared screen.

- [ ] A message with a link to a public page (for example a YouTube video) shows a card with its title and picture within a few seconds, for the sender and for another account. The sender removes it and it goes for both. With Link previews off in Settings, Appearance, a new link gets no card.

### v0.9.1 checks

This release adds database migration `069_profile_banner_and_status.sql`. Take a fresh database backup before the deploy, and copy every new setting from `.env.example` into the production `.env`.

- [ ] Before the deploy: `7882/udp` is open in the host and provider firewalls, and `net.core.rmem_max` is at least 5000000 (see `docs/DEPLOYMENT.md`). Afterwards voice, camera and a 1080p 60 share connect over UDP with four people, and `50000-50200/udp` is closed.
- [ ] voxpery.com `/version.json` reports `v0.9.1` after the deploy, the header badge shows `v0.9.1`, and the server starts without migration errors. Signed-in users stay signed in.
- [ ] The deploy ran from `/opt/voxpery`, and only the release images of `v0.9.1` and `v0.9.0` are left on the server.
- [ ] `docker buildx imagetools inspect voxpery/voxpery-server:v0.9.1` and the same for `voxpery/voxpery-web:v0.9.1` list `linux/amd64` and `linux/arm64`; the `docker_arm64_smoke` job of the tag run passed.
- [ ] Windows desktop: push-to-talk and the mute and deafen shortcuts work with Voxpery in front, behind another window, minimized and in the tray, and the key still types in other programs.
- [ ] Windows and Linux desktop, in a call: F5 and Ctrl+F5 do nothing unless F5 is a shortcut, and Ctrl+R reloads.
- [ ] Windows with a graphics card that encodes H.264: about 20 shares in a row, one of a full-screen game, all use the hardware encoder.
- [ ] Two shares opened at the same moment both show a picture. When one does not arrive, the tile offers Try again and Stop watching.
- [ ] A shared game window that is minimized shows its notice to the sharer and the viewers within about five seconds, and the notice goes away when the window is back.
- [ ] A game shared from Chrome or Edge keeps moving for the viewer through sudden scene changes, and the sharer's own preview is as smooth as the stream.
- [ ] Profile: a moving GIF photo plays only on hover, in the open card and while speaking; a banner, a ready-made drawing and a status message with an end time show on the profile card, on desktop and phone.
- [ ] The updated desktop app (Tauri 3.0.0-alpha.7, CEF 156 on Linux) installs over 0.9.0 through the updater and keeps the session, tray, notifications and the custom server address.
- [ ] Voice works in Chrome, Firefox, Brave and Opera, and file uploads still pass the virus scan.

### v0.9.0 checks

This release has no database migration. Take a fresh database backup before the deploy anyway, and copy every new setting from `.env.example` into the production `.env`; `REDIS_PASSWORD` is new and the server log asks for it while it is missing.

- [ ] voxpery.com `/version.json` reports `v0.9.0` after the deploy, the header badge shows `v0.9.0`, and the server starts without errors. Signed-in users stay signed in after Redis gets its password.
- [ ] `docker buildx imagetools inspect voxpery/voxpery-server:v0.9.0` and the same for `voxpery/voxpery-web:v0.9.0` list `linux/amd64` and `linux/arm64`; the `docker_arm64_smoke` job of the tag run passed.
- [ ] Windows desktop, sharing a game window at 1080p 60 to a real viewer for a few minutes: the sent 1080p layer stays near 60 fps with no second below 30 through sudden scene changes, the encoder is the graphics card's H.264, and Voxpery's own CPU and GPU use is recorded.
- [ ] The same with the entire screen, and with 1080p 30 and 720p 60. Changing the quality from the stream tile does not restart the share.
- [ ] Every share starts with the sharer's own preview off.
- [ ] A viewer in Chrome, Edge and Firefox sees the share, in a small tile, focus view and fullscreen, without a drop in resolution on a good connection.
- [ ] Linux desktop: the share picker offers "Share system audio" for a window and the entire screen, the viewer hears it, and the call's own voices do not come back as an echo. The maintainer tests this on the live release (2026-12-16), so the release notes call it experimental; if it fails, turn it off in the next patch.
- [ ] Windows desktop, half an hour in voice while watching a share: memory use levels off. While minimized, incoming video stops, voice continues, and voice activity does not open on background noise.
- [ ] Push-to-talk on a letter key: the letter can be typed in other programs, the microphone opens in a game, and a mouse side button works. Outside a voice channel the key does nothing.
- [ ] Quitting from the tray during a call removes the user from the channel within a couple of seconds.
- [ ] voxpery.com in a computer's browser: "Download desktop app" sits above "Support Voxpery" in the bottom right corner, and downloads the installer for that system in a new tab without leaving the call. It does not appear on a phone or in the desktop app.
- [ ] Voice works in Chrome, Firefox, Brave and Opera: voice activity, noise suppression, speaking rings, sound cues and notifications.
- [ ] A tab opened before the deploy reloads once, or says a new version is ready during a call, when it needs a file of the old version.

Known issues, accepted for 0.9.0 after the maintainer's test on Windows (2026-12-16); the release notes must not claim them:

- The "Viewers see no picture" notice does not work reliably when the shared game window is minimized.
- Ending the desktop app in Task Manager during a call and starting it again does not reliably remove the user from the channel at once.

### v0.8.0 checks

This release has no database migration. Take a fresh database backup before the deploy anyway, and copy every new setting from `.env.example` into the production `.env`.

- [ ] voxpery.com `/version.json` reports `v0.8.0` after the deploy, the header badge shows `v0.8.0`, and the server starts without migration errors.
- [ ] `docker buildx imagetools inspect voxpery/voxpery-server:v0.8.0` and the same for `voxpery/voxpery-web:v0.8.0` list `linux/amd64` and `linux/arm64`; the `docker_arm64_smoke` job of the tag run passed.
- [ ] Windows desktop: sharing a game window that is then minimized keeps the tile in its last shape (16:9 before the first picture) instead of a small black square, the sharer and the viewers see "The shared window is minimized or not visible", and the share dialog suggests Entire Screen for games.
- [ ] Settings > Appearance > Language on the web and the Windows desktop app: Türkçe reloads the app in Turkish (sign-in and registration, chat, voice, settings, server settings, friends and DMs), dates and times are Turkish, a server error such as a wrong password shows in Turkish, and English switches it back. A fresh browser profile with Turkish as its language, and the desktop app on a Windows with Turkish display language, start in Turkish until a language is chosen.
- [ ] Two users in voice on desktop and phone: tiles keep their size with one to six participants, the server-mute and deafen status lines show under the names, and focus view keeps the "Watch stream" button of an unwatched stream inside its strip tile.
- [ ] Settings > Appearance > Message text size: Small, Default and Large change only the messages, on desktop and phone, and the choice survives a reload.
- [ ] A copied message link opens in a new tab with the message highlighted; Back and Forward move between channels; an address of a server you are not in says so and opens your last channel.
- [ ] The message menu: Copy text, Copy message link, Pin, Mark unread (the channel turns unread from that message for this account on every device), Report and Delete.
- [ ] Keyboard shortcuts in the desktop app: Alt+Up/Down, Alt+Shift+Up/Down, Shift+Esc and Ctrl+/ (Shift+Esc opens the Chrome task manager in Chrome, so check it in the desktop app and Firefox).
- [ ] The member list groups online members by role in role order; members without a role stay under "ONLINE" and everyone offline under "OFFLINE". In a server with more than 25 members, the search box above it finds an offline member, says when nobody matches, and Escape clears it (desktop and phone).
- [ ] A direct message shows the other person on the right; switching conversations switches the person, a group shows Friend Activity, and a note written there appears on that person's profile card. In Settings > Profile, the banner and photo can each be changed and removed with the buttons on and beside them.
- [ ] Send an mp4, a webm and an mp3 in a channel and a DM; on Chrome, Safari and the Windows app each plays after pressing play, seeks to the middle, and starting another pauses the first. Without pressing play the network log shows no request for them. A video opened 20 minutes after the page still plays.
- [ ] The emoji picker finds emoji by Turkish words (for example "kalp", "gülmek") and shows every category tab without a scrollbar.

### v0.7.0 checks

Server migration `068` runs on the first start (it adds `users.disabled_at`). Take a fresh database backup first. Copy every new setting from `.env.example` into the production `.env` before the deploy.

- [ ] voxpery.com `/version.json` reports `v0.7.0` after the deploy, the header badge shows `v0.7.0`, and the server logs show migration `068` applied without errors.
- [ ] `docker buildx imagetools inspect voxpery/voxpery-server:v0.7.0` and the same for `voxpery/voxpery-web:v0.7.0` list `linux/amd64` and `linux/arm64`; the `docker_arm64_smoke` job of the tag run passed.
- [ ] Disabling a test account with the SQL in `docs/DEPLOYMENT.md` (section 9) drops its open web and desktop sessions within 30 seconds and refuses password and Google sign-in; enabling it again restores sign-in.
- [ ] Voice without a microphone in Chrome and Firefox (permission denied, no device, device busy) and on Windows desktop (microphone access off in Windows settings): the user joins as a listener, hears the others, shows as muted, sees no "Could not connect" message, and can talk with "Turn on microphone" once access is back.
- [ ] Two users: a timeout given to a member in voice removes them from the call; they cannot join voice until the timeout ends or is removed, then they can.
- [ ] Windows desktop (installed build, clean profile or with the WebView2 notification permission removed): Settings > Communication > Desktop notifications turns on without a prompt; with Voxpery in the background a DM and a mention each show a Windows notification, a click opens that conversation, Do Not Disturb and a muted server suppress them. Repeat on macOS and Linux.
- [ ] One account on desktop, a browser and a phone: reading a channel message, a DM and a mention on one clears it on the others within a few seconds, and a tab or phone back from the background shows it read.
- [ ] Two accounts: the typing indicator shows and clears in a channel and in a DM; your own typing does not show for you.
- [ ] Phone, signed out: an invite link shows the server preview; "Create account" and "Sign in" each return to the invite afterwards.
- [ ] A moderator moves a member to another voice channel: the member's view follows to the new channel with a notice; a member reading a text channel stays there.
- [ ] Real phone (320 and 375 px wide where possible): the card of an unwatched stream with a "Watching" line and the hidden camera tile stay inside their row; the "Connection lost" banner after a return from the background covers no button.
- [ ] Five messages sent quickly on a slow connection keep their order for the sender, for another user and after a reload, in a channel and a DM.
- [ ] Desktop and phone: switching between channels and servers whose newest messages include photos keeps the newest message in place from the first frame, also after a reload; only a photo never opened in that browser may settle once.
- [ ] `curl -I https://voxpery.com/manifest.webmanifest` shows `Content-Type: application/manifest+json`, and `curl -I https://voxpery.com` shows a single `Strict-Transport-Security` header.
- [ ] Windows desktop Settings > Desktop shows the "Last start" timing, and the browser console shows one `[startup]` line; record both for the slow-start investigation.
- [ ] After uploading a 150-200 KB PNG on voxpery.com, `docker compose logs server | grep "attachment upload timing"` shows the step timings; record them for the slow-upload investigation.
- [ ] Settings > Desktop > Server on the real desktop app: the server address field and its buttons match the settings around them in light and dark themes.

### v0.6.1 checks

No migrations. A server restart is enough; take the usual backup.

- [ ] voxpery.com `/version.json` reports `v0.6.1` after the deploy and the header badge shows `v0.6.1`.
- [ ] Two users in a voice channel: cutting one user's network for about 3 seconds shows no leave and rejoin to the other, and audio comes back by itself; a cut longer than 10 seconds shows the user leaving and removes them from the call.
- [ ] With two server instances, the reconnect after a short cut may land on the other instance: the call goes on and nobody sees a leave.
- [ ] Phone (320 and 375 px wide): with someone sharing their screen, the card of an unwatched stream keeps its viewers and "Watch stream" button inside; the same for a hidden camera tile.
- [ ] Voice settings on Linux, macOS and in a browser show the default microphone and speaker as "Default".
- [ ] README on GitHub shows the Sponsor badge and no AUR install line.

### v0.6.0 checks

Server migrations `065`, `066` and `067` run on the first start. Take a fresh database backup first: `065` deletes every audit log entry older than 180 days, which cannot be undone.

- [ ] voxpery.com `/version.json` reports `v0.6.0` after the deploy, the header badge shows `v0.6.0` without a `Beta` label, and the server logs show the three migrations applied without errors.
- [ ] Self-hosting from a clean server: `scripts/ops/init_env.sh` writes `.env`, `docker-compose.proxy.yml` obtains certificates for the web, API and LiveKit domains, sign-in, messages and a voice channel work over HTTPS, and rate limits see the real client address.
- [ ] `docker compose ps` shows `server` and `web` as `healthy`; an existing Redis with `dump.rdb` converts to the append-only file once on the first start and keeps sign-outs.
- [ ] Stopping Redis for 10 seconds keeps open web and desktop sessions signed in; they recover on their own and a revoked token is still refused afterwards.
- [ ] Stopping the server for 5 minutes shows the "Connection lost" banner after 3 seconds; it clears on return and missed messages load, in a visible tab and in the desktop app.
- [ ] `docker compose restart server` during an upload does not cut it off; two users in a voice channel stay in the call; with two instances, users of a stopped instance show offline on the other right away.
- [ ] `REGISTRATION_MODE=invite` and `closed` with a real Google account: first sign-in follows the mode; existing accounts still sign in.
- [ ] Server Settings resets the invite link: the old link shows an invalid invite, the new one joins.
- [ ] Two devices of one account: reading a channel on one clears its badge on the other; a mention sent while the app is closed shows a badge on the next start; a muted channel is muted on both after a reconnect.
- [ ] Android Chrome (real device) with notifications enabled and Voxpery in the background: a DM and a mention each show a notification, the chat still receives the message, and tapping opens that DM or channel (also listed under PWA above).
- [ ] With VAPID keys set: Settings > Communication offers notifications while Voxpery is closed; with every tab closed, a DM arrives on Android Chrome, desktop Chrome and Firefox and opens the DM; signing out stops them. Record the iOS Home Screen result or the limit.
- [ ] `/compare` shows the Stoat column on desktop and mobile.

### v0.5.4 checks

- [ ] voxpery.com `/version.json` reports `v0.5.4` after the deploy, and the 0.5.3 server changes work there: deleting an account updates its contacts, server name/icon edits reach every member, a DM reaches the sender's other open windows, and reacting in one window updates the reaction in your other windows.
- [ ] Linux desktop (deb, rpm, Flatpak; GNOME on Wayland): Google sign-in through `voxpery://`, a pasted sign-in code, and a second sign-in after signing out in the same process all open the app instead of a blank blue window.
- [ ] Linux desktop on a small or scaled screen (for example 1920x1080 at 150%): the maximize button restores and maximizes the window and its icon follows; with the window snapped left, right and maximized the window buttons stay visible.
- [ ] Two windows of one account in a DM: with the first message still sending (slow network in DevTools), a second message does not replace it, and a first message that fails stays in the list with Retry.
- [ ] Voice: leave a channel and rejoin it at once several times; every join connects (no stuck "Connecting") and `joinTiming` (see `docs/VOICE_SYSTEM.md`) shows the stage times.

### v0.5.4 checks: changes prepared for 0.5.3

- [ ] Prebuilt web image (`docker run` or compose with `WEB_API_URL` set and `WEB_TURNSTILE_SITE_KEY`/`WEB_GIPHY_API_KEY` empty): the container starts and serves the app; with a plain `http://` API on a LAN, avatars load and HTTPS deployments keep `img-src 'self' data: blob: https:`.
- [ ] `curl -sI https://voxpery.com/about/` and `/compare/` answer 308 with `Location: /about` and `/compare` (no `:8080`).
- [ ] Signed-in browser tab: opening `https://voxpery.com/` shows the loading card and then the app, never the landing text; signed out, `/` and `/compare` turn straight from the readable HTML into the page without the loading card.
- [ ] A missing page (`/does-not-exist`) shows the 404 page with `meta name="robots" content="noindex"` after it renders and an un-underlined home button.
- [ ] Sign-in, sign-up and invite screens: the Sign Up/Sign In link is underlined, an error message is readable, password fields are empty without dots, and sign-up says "KVKK Aydınlatma Metni".
- [ ] Screen reader (or the accessibility tree): the Social link reads "Social" plus the unread count when DMs or friend requests are waiting.
- [ ] Android browser in a voice call: no media notification and no audio element from Voxpery besides the call itself.

### v0.5.2 checks

- [ ] The release run builds every platform: the GitHub release has `Voxpery_0.5.2_amd64.deb`, the `.rpm`, `Voxpery_0.5.2_x86_64.flatpak`, the Windows and macOS installers, and `latest.json` lists all platforms at 0.5.2; the `aur-voxpery-bin` artifact exists.
- [ ] A desktop app on 0.5.0 is offered 0.5.2 and updates with the in-app updater.
- [ ] Desktop on Tauri 3.0.0-alpha.7 (Windows, macOS, Linux .deb, .rpm and Flatpak): sign in with Google through `voxpery://`, restart and stay signed in (keyring), log out, check the custom server dialog against a self-hosted server (it uses the TLS provider installed in `custom_server.rs`), and update an installed 0.5.0 to 0.5.1 with the in-app updater (new signature verifier `minisign-verify` 0.3).
- [ ] Linux on CEF 156: typing after startup, tray restore and window switches (`linux_focus.rs`), microphone, camera and screen sharing in the installed app.
- [ ] `cargo tree --locked --target x86_64-unknown-linux-gnu -i glib` in `apps/desktop/src-tauri` shows only `glib` 0.22; then dismiss the Dependabot glib alert as "vulnerable code is not actually used" and close #242 with that output.
- [ ] Arch Linux (clean system, Wayland/Hyprland and X11): build the `aur-voxpery-bin` artifact with `makepkg -si`; the launcher starts the app, Google sign-in returns through `voxpery://`, microphone and screen sharing work, and Settings > Desktop says updates come from the package manager. Then push `PKGBUILD` and `.SRCINFO` to the AUR `voxpery-bin` repository.
- [ ] `curl -s https://voxpery.com/`, `/about` and `/compare` return the static title, summary and JSON-LD before any JavaScript runs, `/about/` redirects to `/about`, and a shared link shows the large `social-preview.png` card. Sign-in and app routes still load the normal shell without a flash of landing text.

### v0.5.0 checks

- [ ] Take a database backup right before tagging: migration `061_group_dm_owner_backfill.sql` changes data and `062_user_notes.sql` adds a table; both run on the first server start after the deploy.
- [ ] On the hosted service, `PUBLIC_API_URL` is `https://api.voxpery.com` or `FRONTEND_URL` is `https://voxpery.com`, and `GET /api/auth/legal-documents` returns `operator: hosted` with the versions that `/terms`, `/privacy` and `/kvkk` show. Existing accounts are asked to acknowledge the new documents once.
- [ ] On a self-hosted server, registration links the documents named by `LEGAL_*_URL`, the legal pages say the server is independent of voxpery.com, and existing accounts are not asked to acknowledge anything until `LEGAL_DOCUMENTS_VERSION` changes.
- [ ] Desktop app connected to a custom server: the CAPTCHA frame opens during registration and legal links open in the system browser.
- [ ] Two users on a real LiveKit server: pausing the sharer's preview keeps the stream running for the viewer, the sharer's tile says it is still running, and resuming brings the preview back.
- [ ] Deleting the account of a group DM owner hands the group to the longest-standing member, who can remove members; the others see the change without reloading.
- [ ] A personal note saved in one browser appears on another device, and a second account cannot see it.
- [ ] Migrations `063_message_search_index.sql` and `064_avatar_files.sql` apply on a copy of production data. `064` rewrites the `users` table, so note how long it takes. Afterwards existing profile pictures still load, and `SELECT COUNT(*) FROM users WHERE avatar_url LIKE 'data:%'` falls to zero as the background job moves them.
- [ ] The backup plan covers `attachments_data` or the bucket: profile pictures are files there now, not database rows.
- [ ] Two users on a real LiveKit server: the publisher turns the camera on and off, then starts a screen share. The viewer sees a `Screen share` tile with stream sound and volume controls and no stuck `Connecting to stream` tile, and switching back to the camera shows a `Camera` tile.
- [ ] Desktop app closed: a browser sign-in opens the app and finishes signing in. Repeat with the app already running.
- [ ] Redis restart during a session: `/health` recovers and sign-in works within a few seconds, without restarting the server.
- [ ] With `ATTACHMENTS_S3_*` set to a real provider: upload, download, delete, data export and account deletion work, and files uploaded before the switch still open. Only RustFS was tested during development.
- [ ] Two backend instances behind a load balancer without sticky routing, on a real LiveKit server: online lists, voice, moderation, voice moves and a reconnect to the other instance work, and stopping one instance clears its sessions within 35 seconds. Automated tests use a mock LiveKit.
- [ ] The first Frontend and Firefox CI runs after this change fill the Playwright cache, and the next runs finish browser installation in under 2 minutes.

### v0.4.11 checks

- [ ] Take a database backup right before tagging: migration `060_membership_cleanup.sql` changes data and runs on the first server start after the deploy. The server log shows the migration applied and the server stays healthy.
- [ ] On a real LiveKit server: joining voice, switching between voice channels and leaving all work, and a call stays connected for more than a minute after joining. Automated tests use a mock of the LiveKit room API.
- [ ] A moderator can still move a member between voice channels, and server mute and deafen still apply.
- [ ] A channel manager can still create, rename, reorder and delete the categories they can see; the owner sees and manages all of them.
- [ ] Changing the email address of a test account signs it out everywhere, and the new address can sign in.
- [ ] Signing out and back in as another account on the same browser and desktop app shows no attachments or last channels of the first account.

### v0.4.10 checks

- [ ] Take a database backup right before tagging: migration `059_security_cleanup.sql` changes data and runs on the first server start after the deploy. The server log shows the migration applied and the service starts normally.
- [ ] The candidate commit passes the server `security` integration module and the web `EmailVerificationGate` tests in CI.
- [ ] Signed-in web and desktop sessions keep working after the deploy: messages, voice join/leave, server settings, account data export and account deletion.
- [ ] Channel managers can still move a channel between categories that have the same permissions; the owner can move any channel and delete any category.
- [ ] Uploading a profile photo and a server icon still works for PNG, JPEG, WebP and GIF, and existing avatars still load. A moving GIF profile photo plays in the profile card and on hover, and is still in lists. A profile banner can be added, is seen by another account on the profile card and can be removed. A status message appears for another account without a reload, disappears when its time is up, and is hidden while its writer is invisible.

### v0.4.9 checks

- [ ] After the deploy, a signed-in account is asked once to acknowledge the `2026-10-23` Terms, Privacy Notice and KVKK notice and then continues normally; registration shows and records the same versions. `/terms`, `/privacy` and `/kvkk` match `docs/` word for word.
- [ ] Upload a profile photo and a server icon whose file extension or type label is wrong (a JPEG saved as `.png`): it is shown everywhere, and a file that is not an image is refused with an error.
- [ ] Profile cards, message search, timeouts, the audit log and moderation lists show dates like chat ("Aug 8, 2026 06:09 PM") with the browser set to another language.
- [ ] Quick Search (Ctrl+K) lists voice channels with a speaker icon; picking one opens the channel without joining it.
- [ ] Clicking a voice channel shows "Connecting to …" and a disabled "Joining…" button until the call starts, also when switching from another voice channel; a failed join brings Join voice back.
- [ ] Focus view at 1920x1080, 1366x768, 960 px and on a phone: no scroll bar with the strip shown or hidden, the strip stays on one line with "+N" for the rest, and the strip arrow never covers the stream's fullscreen button. A camera can be focused, Esc leaves the focus view, double-clicking the focused stream toggles fullscreen, the hidden strip stays hidden after a reload, and a speaking participant's camera tile gets the ring.
- [ ] Desktop (Windows, installed release build): fullscreen from a maximized window on the monitor with the taskbar covers the whole screen with no band or border, and the window is maximized again afterwards; check a second DPI scale or taskbar position if available.
- [ ] Desktop (Windows): with Voxpery started at login (in the tray), install the update from Settings; the new version opens in front. A later login without an update still starts in the tray.
- [ ] Production server: the log pruning cron is installed (dry run checked first), `db_backup.sh` removes backups older than 14 days, and the one-off pre-cleanup SQL dump is deleted (M-110).

### v0.4.8 checks

- [ ] Two users in voice: when one closes their browser or tab, the other sees the stream tile, the leave sound and the channel list change together within a few seconds, and the leave sound plays once. A short network drop does not end the call.
- [ ] A shared window, a 16:10 screen or a screen without its taskbar (not 16:9) sits in a 16:9 tile the size of the other tiles, uncropped with dark bars, in the voice grid and in focus view (v0.9.0).
- [ ] Desktop (Windows, installed release build): fullscreen from a maximized window on the screen with the taskbar covers the whole screen, and the window is maximized again afterwards.
- [ ] Focus view: the strip of other participants sits under the focused stream, picking a tile there focuses it, and the strip can be hidden and shown (desktop and phone).
- [ ] The voice channel timer shows three green bars and the time without shifting, and is readable in Voxpery Blue, Dark, Light and Custom.
- [ ] Same account on two tabs or devices: the one not in voice offers "Join here"; joining there moves the call, the first shows "Voice moved", and other participants hear no leave or join sound. Closing the tab that is in voice removes the account from the channel while the other tab stays open.

### v0.4.7 checks

- [ ] Migration `058_avatar_urls.sql` applies on a copy of production data; member, friend, direct message and chat author lists show uploaded avatars through `/api/images/users/{id}/avatar` (no `data:` URLs in those responses), and avatars still load after sign-in on web and desktop.
- [ ] Desktop (Windows and Linux, installed release builds): entering screen-share fullscreen also makes the window fullscreen with no taskbar gap or colored border; leaving it restores the maximized window. Focus view and the floating player show a 16:9 share without side bars.
- [ ] iPhone with iOS 27 or later (Safari): in a call the box shows five buttons beside a readable channel name; "Share screen" starts a share that a second person sees, says that it has no sound, and ends from the same button. Android browsers do not show the button.
- [ ] Two users in voice with one camera and one screen share: tiles keep 16:9 at 1440x900 and on a phone; LiveKit `livekit-client` 2.23 joins, reconnects and switches devices normally.
- [ ] Public pages (landing, About, Compare, legal, sign-in, invite, 404) stay on Voxpery Blue while Dark, Light and Custom apply inside `/servers` and `/social`, without a flash on reload.
- [ ] Session ended in another tab: the next action shows the sign-in notice and returns to the same page after signing in.
- [ ] Timeout, kick and ban: the affected member sees the notice and the composer state; Unban and Clear timeout name the member.

### v0.4.6 checks

- [ ] Desktop (Windows, macOS, Linux, installed release builds): settings, tray-on-close, deep links, update install, media permission settings, keyboard refocus and the custom server panel still work now that the app's own commands need an `allow-*` permission in `default`.
- [ ] Desktop custom server: entering `https://voxpery.com` (website) and `https://api.voxpery.com` (API) both find the server; the trust prompt names the website; an unreachable address and a site without a Voxpery server show their own messages. `https://voxpery.com/.well-known/voxpery/client` returns the API origin as JSON after deploy.
- [ ] Images through the image proxy keep loading during a long session (grants now refresh every 2 hours); after logout, and after a password change on another device, old proxy URLs return 401.
- [ ] The release's `latest.json` is written by the `updater-manifest` job and lists `windows-x86_64`, `linux-x86_64`, `darwin-aarch64` and `darwin-x86_64` (with their `-nsis`, `-deb`, `-rpm` and `-app` keys); no platform job failed on it.
- [ ] The first page loads normally on desktop and mobile web, and icons on every screen render (icons now load with their screens).

### v0.4.5 checks

- [ ] Production `.env` has `POSTGRES_APP_PASSWORD` before the deploy (without it the deploy stops at `docker compose config`); after the first start, `docker compose logs postgres-app-role` shows the role is ready, the server connects as that role, and the other production secrets pass the startup checks.
- [ ] Migrations `054`–`057` apply on a copy of production data: pins keep their author field nullable, old attachment references get their ids, the GIN indexes build, and `server_members.role` is dropped; channel, member, message and attachment views still load.
- [ ] Deleting a message with a file frees upload quota (after the 24-hour grace for fresh uploads); deleted and edited DMs update at once for the other member and the author's other device.
- [ ] Desktop (Windows, macOS, Linux, installed release builds): sign-in, keyring session after restart, updater, HTTP requests, deep links, voice and screen sharing work with only the `default` capability and the main window created in code.
- [ ] Desktop custom server on each platform with a custom `https` server and `http://localhost`: check, trust, restart, email and Google sign-in, voice; switching back to voxpery.com keeps both sessions separate; the setting survives an update.
- [ ] Voice joins without Google STUN from mobile data and a corporate or other NAT network on real devices.
- [ ] Member list shows kick, ban and timeout only for members the viewer outranks.

### v0.4.4 checks

- [ ] Linux desktop (Ubuntu `.deb` and `.flatpak`, Wayland/XWayland and X11): at startup, after minimizing and restoring, after switching to another window and back, on the sign-in screen, and after clicking elsewhere in the app, clicking the message box shows a caret and typing works; header dragging and window buttons still work; clicking Voxpery and quickly switching to another app does not pull focus back.
- [ ] Linux Flatpak from this release starts and opens its window on a clean system.
- [ ] Social: the "+" next to Direct Messages opens the friend picker on desktop and mobile, by mouse and keyboard; search works; one friend opens the existing DM; with no friends the picker explains why it is empty.
- [ ] Group DM with three real accounts: create with and without a name; all members see it at once and receive messages and notifications; rename, add a friend, the owner removes a member (they lose the group at once), a member leaves, the owner leaves and ownership passes on; a group of 8 cannot grow; non-friends cannot be added.
- [ ] DM privacy: a friends-only account writes first to a non-friend, who can reply; a non-friend cannot start a DM or write before that; group members who are not friends can talk inside the group.

### v0.4.3 checks

- [ ] Windows desktop app: start and stop sharing a whole screen and a window 20 times, pressing Alt+Tab right after each stop. The app keeps answering, Voxpery's share bar appears every time, and its Stop sharing and Hide work. `voxpery.log` (see `docs/DESKTOP_RELEASE_HARDENING.md`) lists the shares and no freeze.
- [ ] Desktop title bar (Windows, macOS, Linux): no system title bar; drag the header and the sign-in strip, double-click to maximize and restore, minimize/maximize/close; close follows "Keep running in tray on close"; Linux edge resizing on GNOME and KDE.
- [ ] Quick Search is centered in the header on web and desktop; narrow windows and mobile show the search icon on the right.
- [ ] Change and then remove a profile photo: the avatar next to that account's messages updates at once in a server channel and a DM, for another signed-in account too, and stays after switching channels.
- [ ] Join a voice channel and hide the member list: the voice screen fills the freed space; showing the list restores the layout.
- [ ] Linux Flatpak (clean system, Wayland and X11 separately): install `Voxpery_0.4.3_x86_64.flatpak`, start, sign in (including Google through `voxpery://`), restart and stay signed in, microphone, camera, screen sharing, notifications; update by installing the next version's file keeps the session and settings; CEF sandbox stays on.

### v0.4.2 checks

- [ ] Desktop (Windows, macOS, Linux): Sign Up stays inside the app with the same form as the web; the CAPTCHA is solved in the app and the new account is signed in without opening the browser.
- [ ] Desktop: Continue with Google brings Voxpery to the front and signs in on Linux (CachyOS and Ubuntu), Windows and macOS. When the app does not open, the browser page shows a one-time code that signs in under "Use a sign-in code".
- [ ] Server owner: right-click a text and a voice channel > Channel Permissions opens the Permissions tab; overrides save. A member with Manage Channels who is not the owner does not see Channel Permissions.
- [ ] Kick, ban and leave (from another device) a test account that has a channel open: the server disappears from its list at once and it lands on another server or Social; voice disconnects on kick and ban.
- [ ] Server channel: scroll up, open Social (DM) and come back: the same messages are on screen. Scroll back to the latest message, leave and return: it opens at the latest message.

### v0.4.1 checks

- [ ] Server owner: create, edit, reorder and assign roles; edit channel and category permissions. A member with role or channel management permissions sees no role assignment, channel Permissions tab or Category Permissions and cannot change them; channel editing and moderation actions still work.
- [ ] Leave, kick and ban a test account while it has a channel open: it stops receiving new messages and voice updates immediately and cannot rejoin voice.
- [ ] Server icon: choosing an image opens the crop editor; Cancel keeps the old icon, Save photo updates it for other members.
- [ ] Server channel: scroll up into older history (loading older pages), switch channels and return: the same messages are on screen.
- [ ] DM: typing `@` suggests only the two participants, never `@all`.
- [ ] Press Leave while voice is still connecting: the join is cancelled and does not connect afterwards.
- [ ] Linux desktop: type in a DM and a server channel after startup, after minimizing and restoring, and after switching to another window and back.
- [ ] Windows: Settings > Installed apps shows the full Voxpery icon.

### v0.4.0 chat and layout checks

- [ ] Desktop (1024 px and wider): the member list button in a server channel header hides and shows the member panel; the chat widens, the draft and scroll position stay, and the choice survives a reload. Below 1024 px the button still opens the member sheet.
- [ ] Mobile: the channels button in the chat header opens the channel list; choosing another channel closes it, and the previous channel keeps its draft.
- [ ] With a server channel open, focus another window and send messages from a second account: the channel shows unread, and returning to Voxpery shows the "New messages" divider before them. Repeat in a DM.
- [ ] Linux desktop: joining voice shows "Voice not supported here" with the browser suggestion, not "Voice connection failed".
- [ ] Server name menu: Invite People copies the invite link with Copied feedback for owners and regular members; Server Settings opens settings; Escape and outside clicks close the menu and return focus. Desktop and mobile.
- [ ] Reply to an old message in a server channel and a DM: the reply shows its name and start; clicking it goes to the message (desktop and phone), also when it is no longer loaded. Edit the message from another account and the reply shows the new text; delete it and the reply says "Deleted message".
- [ ] Search in a server channel and a DM: results open beside the chat (desktop) or as a sheet (mobile) with count and scope; the chat and draft stay; Go to message opens an old message with its surrounding messages (server channel) or after loading history (DM); closing search keeps the chat position.
- [ ] Scroll up in a busy channel while a second account sends messages: the view does not move, the jump button shows the new message count, and a "New messages" divider marks the first one. Mentions show a red @ badge in the channel list and a mention count on the server icon.

- [ ] Scroll up in a busy channel and a DM, switch to another conversation and back: the same messages are on screen, also after the latest page reloads; from the latest message, returning opens at the latest message.
- [ ] Choose a new profile photo and press Done, Escape or another Settings section without saving: a prompt offers Save photo, Discard and Keep editing; Save photo uploads the crop and closes Settings.

### Chat state regression checks (#361)

- [ ] Open an attachment preview using Enter. Initial focus is inside the dialog; Tab/Shift+Tab stay inside, Escape closes it, and focus returns to the trigger. Background controls are inert until dismissal.
- [ ] At 320/390px and landscape, an open conversation fills the screen, and its back button, the phone's back key and the edge swipe lead to the list. The closed list is excluded from Tab navigation; desktop sidebars stay visible after resizing.
- [ ] Compact Attach, emoji/media and Send hit targets are at least 44px without enlarged icons or overlap. The counter appears near the character limit. Empty/whitespace Create, Join and Send stay disabled; uploaded attachment-only messages remain sendable and pending/failed uploads stay blocked.
- [ ] Audit Log has one heading and readable category/raid actions. Safety raid rows show counts and time windows; raw metadata is available only after expanding Event details and wraps without horizontal overflow.

- [ ] At 1920x1080, verify the first active-voice server outline is fully visible. Drag servers to first/last slots and across a long scrolling list: a clear insertion marker follows the destination and order persists after reload. Social/Create/Join remain reachable.
- [ ] Visit every Server Settings panel and Safety subtab with an authorized owner/moderator. Long Roles and Raid Events content stays inside cards and can scroll to the final item. Repeat at 1024x600; verify member-only views cannot perform privileged actions.
- [ ] In Quick Search, people show their photo and status and servers their picture; a friend without an open chat is listed once as "Friend", and picking them opens the chat. Type `@` in a channel: each person has a photo (or first letter) and status, and the arrow keys keep the chosen row in view.
- [ ] Open Quick Search: People, Servers, and Channels have distinct headings; filtering, ArrowUp/Down, Enter, Escape, and Tab containment follow the visible order. Empty results have no empty group headings.
- [ ] Scroll a long Quick Search list at 1920x1080 and a compact width. The dimmed background has no full-screen blur, pointer hover does not move the list, and keyboard selection remains visible. Compare production-build frame times on the test device; do not infer native/GPU performance from headless samples alone.
- [ ] Switch photo-heavy channels repeatedly and add/remove a reaction on an image: cached previews do not flash or resolve again solely because signed URL parameters renew. Wide/portrait/square image frames have no empty right-hand box, preserve their aspect ratio, and do not move a history reader.
- [ ] Create and rename a category, text channel, and voice channel containing `#`. Category URL paths remain encoded; invalid characters, consecutive spaces, overlong names, uniqueness, and authorization rules still apply.
- [ ] In the default community welcome guide, Message opens text chat and Join voice starts the normal microphone/LiveKit join flow; the project link and duplicate default task pills are absent. A voice channel without Connect permission cannot be joined. Custom starter tasks and recommended channels still appear. Check dismissal and wrapping at 1100px and 390px.
- [ ] In the account dock, clicking the avatar opens the profile; clicking either the username or status line opens one status menu. Keyboard activation and narrow/mobile profile access remain usable.
- [ ] With a long account name in the desktop dock, the name truncates without overlapping Online, the status control, avatar, or Settings; hover shows the full name. The compact mobile dock stays aligned.

- [ ] Download a ZIP in channel chat and DM: inline progress/start feedback appears; rapid repeated clicks do not create duplicate downloads. Simulate a failed request and retry. Confirm the actual file in the browser/desktop downloads folder (start feedback is not completion confirmation).
- [ ] Switch all Settings tabs at desktop and small-window sizes: the outer dialog height remains stable and content can scroll when necessary.
- [ ] From an old pinned server message outside the loaded history, use Go to message: the target loads and is highlighted. Newest returns to live history; a deleted target reports an error. Verify keyboard channel/member/voice menus and the "+" menu and its Create/Join Server dialogs: Tab, Escape, and focus return on web and desktop.
- [ ] Hover grouped messages in wide and narrow chat panes: actions never cover glyphs or move text on hover. Send portrait and wide photos: inline previews show the full frame at a bounded size and still open the image viewer.
- [ ] Open a chat external link in wide and narrow windows: the warning URL stays readable without horizontal overflow, and Cancel/Escape returns focus to the link.
- [ ] Open a DM with more than 50 messages and scroll upward through multiple pages without jumping to the bottom or skipping messages.
- [ ] Return to a previously read DM/channel, including after switching servers: normal entry shows the latest messages. Explicit notification/history jumps still show their target.
- [ ] At 1920x1080 on web and desktop, rapidly switch cached/uncached channels and DMs, including while an older request is pending. Load a delayed GIF/photo, refresh content without changing the message count, and expand the composer: latest mode stays at the bottom without an unsolicited Newest action.
- [ ] Read history using wheel, touch, scrollbar, and PageUp/Home; load older pages and allow media/reactions to resize. The visible message remains anchored rather than snapping to latest. Verify pinned/search/notification targets remain visible after delayed measurements. The small bottom-right latest arrow has an accessible name/tooltip, does not reserve a full-width strip or change chat height, and restores latest mode when clicked. Repeat at a narrow desktop and mobile viewport. The automated Chromium tests do not replace a real Tauri check.
- [ ] Check 1920x1080, 1024px, 1023px, 800x600, and mobile: desktop panels remain at 240px; below 1024px drawers/member sheets remain reachable. Type messages, view square/portrait/wide photos, open search, and resize with a draft and while reading history. No clipping or unwanted scroll jump occurs.
- [ ] Open the shared emoji/GIF picker beside Attach files using pointer and keyboard; all tabs remain usable without covering the composer. Reopening, switching conversations, and reloading remember the selected tab. Escape returns to the trigger. The right side contains only the character counter and Send; the attachment button works from the keyboard and read-only controls stay disabled.
- [ ] Scroll slightly upward: the latest arrow stays hidden without forcing the chat downward. Scroll further: the arrow appears inset from the scrollbar, without resizing chat/composer; click it to return to latest.
- [ ] Attach a photo and ZIP: preview cards show filename, size, and honest upload activity, then become ready without changing height. Sending stays disabled while uploads are pending/failed; remove and failed-upload retry work. Reduced motion disables animation; narrow layouts do not overflow.
- [ ] Open Settings: initial focus, dialog name, Tab/Shift+Tab containment, inert background, Escape, and focus return work on web and desktop. Repeat account subdialogs and the voice-device listbox without submitting sensitive changes. The app remains interactive after closing.
- [ ] At 320px, 390px and 800px, open Settings directly from the topbar gear beside Quick Search in both Social and Servers. No profile detour is needed; Escape/Done restore trigger focus. At desktop width, only the account-dock gear is shown. Social's Friends row stays separated from the header divider; the DM heading count represents conversations, not unread messages, and per-conversation unread indicators remain. Presence subtitles stay readable in dark/light themes. Hover truncated DM, member, voice and channel names to read their full labels; channel descriptions do not replace the name.
- [ ] At 320x568, 390x844, 800x600 and short landscape sizes with many servers, the "+" button stays visible above the account dock. Open/cancel both dialogs from its menu, scroll to the last server, and verify that it is not covered by profile/voice controls.
- [ ] At 800x600 and 320x568, switch every personal Settings section with the named section selector. About and Done remain reachable, the frame stays stable, content scrolls without horizontal overflow, and resizing to desktop preserves the selected section. Verify the Desktop option in the real Tauri client.
- [ ] Open Export, Delete account, Username, Email, and Password from Settings. Cancel, Escape, and backdrop dismissal close only the child, return to its original tab and trigger, and clear private drafts. Reopening starts clean. Successful export returns to Privacy & Data; successful deletion and password changes retain authentication guardrails.
- [ ] Check every personal and Server Settings section, including Roles, Community, Audit Log, Reports, AutoMod, and Bans: no background gradients, backdrop blur, or decorative filter/shadow effects. Flat surfaces, selected states, keyboard outlines, warnings, and live microphone feedback remain readable across dark/light/custom themes.
- [ ] Repeat focus containment in Server Settings, Create/Edit Channel and category forms. Cancel nested discard/delete confirmations and verify focus returns to the parent; discarding unsaved Settings restores its server-header opener and removes background inert state.
- [ ] At 390x844, open channel and DM search: a readable query field fills the compact header, Close remains visible, and closing restores the title/pin/member controls without horizontal overflow.
- [ ] On desktop and portrait/landscape compact layouts, Escape and Close return conversation-search focus to its trigger and clear the query, including Ctrl/Cmd+F entry. Opening Pins instead retains focus on the Pins button.
- [ ] Below 1024px, About and Compare expose Compare/Source/Contribute/Security through Open navigation without desktop-only download, Self-host or Releases actions; verify Escape, outside click and link selection dismiss it. Desktop links remain visible without opening a menu.
- [ ] Verify Communication selects, voice-volume sliders, sensitivity/activation selects, AutoMod fields and role color have accessible names. Assign then clear a microphone shortcut: web feedback describes the focused tab, desktop feedback describes the global shortcut.
- [ ] On login/signup, clicking each visible field label focuses the correct input. Keyboard links preserve post-auth redirects; password and confirmation have distinct accessible names and correct autofill hints. Legal acceptance gating stays unchanged.
- [ ] Change Custom Light between distinct colors: chat, panels, Settings, headers, and inputs visibly update; text stays readable. Changing only accent does not recolor surfaces. Refresh and reopen Settings to verify persistence; Reset defaults clears both overrides.
- [ ] Receive a DM while it is open, and while the app is backgrounded: unread clears when viewing/returning to the conversation, not when merely prefetching or loading older messages.

### Candidate details

- Version:
- Commit SHA:
- Git ref / tag:
- Deploy channel:
- Docker image tag:
- Web URL:
- API URL:
- Release type: `web-only` / `desktop` / `voice` / `security` / `hotfix`
- Tester:
- Date (UTC):
- Environment:
- Release / Smoke workflow run URL:
- Desktop artifact workflow run URL, if applicable:

## 1) Required PR Gates (must be green)

- [ ] `Checks / Secret Scan`
- [ ] `Checks / Backend`
- [ ] `Checks / Frontend` (lint, unit tests, core UI smoke, build)
- [ ] `Checks / Frontend (Firefox)` (core UI smoke in Firefox)
- [ ] `Checks / Desktop` (Linux launcher validation, desktop `cargo check`/`cargo test`)

## 2) Security and Release Gates (mandatory)

- [ ] Relevant `Security / CodeQL` analyzers are green or did not run because no matching files changed.
- [ ] `Security / Dependency Audit` is reviewed; unresolved upstream-blocked advisories have an explicit release decision recorded.
- [ ] Web container health responds through the host mapping (`curl -f http://localhost:${WEB_PORT:-5173}/healthz`) while the container uses unprivileged nginx on internal port `8080`.
- [ ] Remote avatar/server icon/inline media proxy rejects localhost/private targets and still loads normal public HTTPS images.
- [ ] Manual `Release / Smoke` workflow completed successfully against the release candidate API.
- [ ] Manual `Release / Smoke` workflow completed successfully against the release candidate web URL.
- [ ] Manual `Release / Smoke` workflow run URL is recorded in Release Candidate Info.
- [ ] Tag-triggered `Release / Metadata` check passed for web, server, desktop, and changelog version-bearing files before Docker publishing.
- [ ] `Release / Smoke` validated strict API `/health` and web `/healthz` security headers, including HTTPS HSTS, frame denial, MIME sniffing protection, referrer policy, Permissions Policy, and surface-specific CSP.
- [ ] CI/release workflows ran against the exact release commit SHA or tag recorded above.
- [ ] Docker images were built with an immutable `sha-<commit>` or `vX.Y.Z` tag, and production deploy did not use `latest`.
- [ ] For `main-candidate` deploys, the manual deploy workflow built and published Docker images for the exact candidate ref before starting deploy.
- [ ] Stable GitHub Release publishing automatically waited for both immutable Docker images and deployed their exact shared `vX.Y.Z` tag; any intentional manual redeploy is recorded instead.
- [ ] Release deploy guardrails verified registry presence for both images, three consecutive origin stack health checks, public web `/healthz`, immutable image tag format, stable entry-point cache policy, and the exact `/version.json` image tag.
- [ ] Production top bar shows the expected `Beta` version badge tag (`vX.Y.Z` or `sha-<commit>`).

## 3) Focused Interaction Regression Pass (when affected)

- [ ] With the same account in two sessions, join a server and edit the profile in one session. The other updates its server list and own profile without reloading. Disconnect/reconnect the second session and verify reconciliation. Open the own profile: About me and Member since appear when available.

- [ ] Open a profile from a message author, member row, and bottom-left own avatar/name. The separate status control still changes status; Edit profile opens settings.
- [ ] In Profile settings, select landscape, portrait and square photos. Drag and use the Zoom slider, mouse wheel, and arrow keys; the round preview matches the saved square image. Centered editing actions remain reachable. Changing files replaces the draft, Cancel/closing Settings keeps the old avatar without a profile request, and Save updates it once. Retry after a failed save; unsupported or oversized files show an inline Profile error. Clicking the error does not close Settings; a valid selection clears it. Repeat at 320px and on desktop.
- [ ] Create a server: its welcome guide starts disabled with no selected channels. Configure multiple text/voice channels and enable it. Text opens chat and voice uses the normal join flow. Renaming updates labels; deleted channels disappear and replacements are not selected automatically. Dismiss and reload; disable in server settings and reload. Existing preferences remain unchanged.
- [ ] Select an oversized profile image: the error appears below photo controls without moving the profile card or About me field. Clicking it keeps Settings open; a valid selection clears it.
- [ ] Edit a multiline message: Enter saves, Shift+Enter adds a line, Escape cancels, and IME composition does not submit. Save and Cancel remain reachable in narrow chat panes.
- [ ] Desktop channel/member panels keep their default widths with no resize handles. Previously stored widths have no effect after reload. On Windows at 100%, 125% and 150% scaling, a window snapped to half the screen still shows the channels; at 125% and 150% the member list opens over the chat. A message being written and a call go on while the window changes size.
- [ ] Switch Custom theme between Light and Dark, set an accent color, and reload: palette, control contrast, and selection persist without unreadable links.
- [ ] Signed-out `/` and signed-in `/about` show the landing page; signed-in `/` still opens the app. `/compare` opens directly and after refresh with its own title/canonical URL. All three public routes keep the same logo size and header alignment. `Open Voxpery` returns to the app and still enforces current legal acceptance. The desktop landing navigation fits without overflow, and the Contribute link opens the contribution guide.
- [ ] At 1920x1080, 1366x768, and 1024x768, the full landing preview, actions, and legal footer fit without vertical scrolling or image cropping. Compare's default view also fits these desktop viewports with its complete table and footer. Expanded sources and shorter windows may scroll naturally. At 1023px and below, desktop installer/release links are absent and the browser entry is prominent; test 800x600, 390x844, and 320x568 with natural scrolling and usable compact navigation. Compare highlights Voxpery, preserves keyboard-scrollable comparison data, sources, and legal links, and makes no unsupported performance claims.
- [ ] Inspect Social with pinned and recent DMs, unread counts and a long name: headings are readable, rows remain compact, the selected conversation is marked, and a long list scrolls without horizontal overflow. Pin/hide/context actions remain usable on desktop and touch layouts.
- [ ] Verify the inset Friends navigation button is outlined even when inactive, has visible keyboard focus, and aligns with conversation rows. DM hide controls appear on hover or keyboard focus, stay visible on touch layouts, and hide only their conversation without opening it. Long names and unread counts do not overlap the controls or change row dimensions.
- [ ] Compare Social's right panel, the server member panel, and the support footer in dark, light and custom themes: all use the same flat surface without a panel gradient or decorative shadow. The panel has no Community, GitHub or About links. Social's dock has no redundant brand heading. Check Support's entire row, including its padding, in Social and server views. Member rows retain their existing dimensions and interactions.
- [ ] With enough servers to overflow the rail, move the pointer outside it: the scrollbar thumb is hidden. Hover, keyboard-focus an icon or drag a server: the thin thumb appears without moving icons. Wheel/keyboard scrolling, first/last reorder slots, active-voice outlines and fixed Social/Create/Join controls remain usable. A short server list has no unnecessary scrollbar.
- [ ] Right-click a member, a DM and a voice participant, including your own voice row. Member/DM menus share a 224 px preferred width; voice menus start at the avatar and fit the remaining sidebar width. Menus open below the row when space permits, otherwise flip/scroll without covering it. Check long names, volume/move controls, permissions and Escape/focus restoration in short desktop and compact mobile layouts.
- [ ] At 1920x1080 and 1024x600, Social's 240 px information sidebar shows Friend Activity alone, with no redundant brand heading or project links. Social, DM, and server views each show one Support Voxpery link in the separate footer, with no GitHub feedback box or bug/feature buttons anywhere. Check Tab/Shift+Tab, Enter, visible focus, long labels and dark/light/custom themes without clipping or footer overlap. Below 1024 px the information panel/support footer remain hidden. With no friends, the empty Friends page opens or joins the official server; support and downloads open outside the active app view. Repeat while connected to voice and watching a stream: playback and connection continue. Server member lists stay unchanged.
- [ ] In the expression panel, scroll results without moving the tabs/search/filters; use ArrowLeft/Right, Home/End, clear a no-results query, and close using the Close button or Escape. Emoji categories, GIF collections and favorites expose their selected state. Check both modes at 1920x1080, 800x600, 390x844 and 320x568 without clipped labels or controls; reopening retains the last mode.
- [ ] With a mouse, empty/filled GIF favorite stars stay hidden while idle, including the Favorites collection, and appear when hovering a tile. Leaving after clicking a star hides it again. Tab navigation reveals the control and allows toggling; touch devices retain direct favorite access.
- [ ] At 1366x768 and 800x600, login and registration keep the submit button, Google sign-in, and account-switch link reachable through vertical scrolling when necessary; the same controls remain reachable on mobile and in a resized desktop window.
- [ ] From Settings, About Voxpery opens `/about` in a new web tab or `https://voxpery.com/about` in the desktop system browser without leaving the active app session.
- [ ] At 1920px, 1100px, 390px and 320px, Friends has a fixed header/filter/search toolbar, unframed rows and separate profile, message and more-actions buttons. Search is case-insensitive and literal, respects Online/All and clears via Escape or Clear; no-results and no-friends states remain usable. Scroll a long list to its last row without moving the toolbar or covering the account dock. Check long names, offline/DND labels, dark/light/custom themes and keyboard focus. Add friend clears search and focuses the username; Enter sends once, disables pending controls, retains the draft after failure and permits retry. Search both request lists, then accept/reject/cancel and verify the original actions still work.
- [ ] Friends has exactly Online, All and Add Friend filters, with no duplicate header action. Add Friend includes the sending form and incoming/outgoing lists; its badge counts only incoming requests and names that meaning for assistive technology. Repeat sending with Enter, accepting/rejecting/canceling, search/focus and long badge counts at 320px without truncating Add Friend.
- [ ] On Social desktop, Friend Activity shows only online/DND friends in accessible voice channels, with avatar/name and server/channel context. A sharing friend appears once with a small indicator; non-friend streams, self, offline/invisible users, private/unknown channels and departed servers never appear. Empty/loading/disconnected states are readable. Reconnect hides old activity until fresh snapshots arrive. Repeat long names and many rows at 1920x1080, 1100x600 and 1024x768: only activity scrolls, resource links and Support stay reachable, and mobile keeps the dock hidden.
- [ ] Click and keyboard-activate a streaming and non-streaming Friend Activity row, both outside voice and while connected to another channel: only the correct server/channel opens. A click on the row causes no confirmation, microphone prompt, voice movement/disconnect or new media subscription. Connect permission is not required merely to view the channel. Join in the row joins and stays on the page, and is missing without Connect permission. Join and Watch in the voice-channel UI still work with real second-user media. Stop watching remains fully clickable in the floating preview's upper-right corner; its outer edge still resizes.
- [ ] In voice participant rows, check camera, LIVE, self mute/deafen and server-only mute/deafen flags, alone and combined, on desktop/mobile and dark/light/custom themes. Tooltips and accessible labels distinguish self/server states; icons and long usernames stay within the panel without glow or duplicate mute badges. The compact channel-active-time clock retains a 72 px width through minute/hour transitions without moving the channel name or truncating `1:00:00`; it is not a personal connection timer. Hide the browser tab and return: elapsed time catches up without changing voice or media state.
- [ ] On Add Friend, blank and whitespace-only usernames keep Send Request disabled with a clearly neutral surface, including on hover. Enter on these drafts sends no request. A nonblank username enables the flat, icon-labelled button; sending disables both controls and completion clears the draft/disabled state correctly. Input and button share the same font and 40 px height. Repeat dark/light and 1920/1024/390/320 px layouts with no clipping, including keyboard focus and retry after failure.
- [ ] While watching a remote screen share, open channel chat and Social/DM: the mini player starts upper-right. Drag to all four corners and shrink/enlarge it: it stays within central content without covering sidebars, composer or call controls; video and screen audio continue without reattachment or resubscription. Size/position survive returning to voice and leaving it again. Repeat keyboard movement, viewport resizing and a narrow mobile viewport. Opening the video returns to the correct voice channel; Stop watching affects only the viewer subscription. It disappears when the publisher stops or the viewer leaves voice.
- [ ] In a two-user call, one remote screen share produces a share tile plus the other participant's avatar, not three cards. Repeat camera-only, camera plus screen (two media tiles for one owner, still two participants), unwatched/hidden media, and local publishing. Available/connecting and hidden cards retain the owner's profile photo or initial; active camera/screen overlays also identify the owner with a compact avatar. Stopping the last media restores that participant's avatar, without changing call membership or audio.
- [ ] Move the watched preview by dragging its body with the primary pointer or touch: releasing a drag does not return to voice; an ordinary click or keyboard activation still does. Only Stop watching and a bottom-left resize icon are visible; all four corners are resizable hit targets with appropriate cursors and keyboard focus. Resize from each corner: the opposite corner stays fixed, native stream aspect ratio is preserved, width limits/content bounds are respected and playback continues. Stop watching sits in the upper-right corner with equal small top/right insets; its entire button surface remains clickable above the resize target, while the outer corner edge still resizes. Test 16:10, square, portrait and ultrawide sources, including a source resolution change: the full frame fits without cropping or added black bars. Move the preview away from content edges before testing growth. Repeat after Friends/DM view changes and composer/viewport resizing; ordinary message/reaction updates do not reset position or size.
- [ ] After visiting a server chat, open Friends and drag the watched preview to each edge: retained hidden chats never cause it to cross the visible central pane or cover server/DM/member panels. Repeat in DM and after switching back to server chat, on desktop and mobile. The owner name overlays the original video with a transparent background, not a full-width dark strip; check readability on bright and dark streams.
- [ ] With at least 12 voice participants plus an active camera and screen share, desktop and mobile grids remain inside the viewport, preserve the shared-screen priority, and do not overlap the call bar or each other.
- [ ] In Friends and Direct Messages, open actions through both right click and the three-dot button near every viewport edge: menus stay inside their owning panel, keyboard focus starts on the first action, and only context-appropriate profile/message/friend/DM actions appear.
- [ ] In Friends, DM, channel/category and member/voice action menus, Up/Down wraps between available buttons and Home/End reaches the first/last action. Hidden/disabled actions are skipped. Tab and Escape retain their existing behavior and dismissal restores the opener. Voice volume sliders and channel selectors retain their native arrow/Home/End controls.
- [ ] In the desktop app, verify global push-to-talk while Voxpery is focused, unfocused, minimized, and hidden in the tray: hold transmits, release stops, and focus loss, channel leave, shortcut changes, or switching to Voice Activity never leaves the microphone open.

## 4) Web Smoke Tests (mandatory)

- [ ] Register works.
- [ ] Login works.
- [ ] Password reset request + reset flow works.
- [ ] A Google-only account can request an email reset, establish a local password, sign in with that password, and remain connected to Google.
- [ ] Connecting Google to an existing email/password account does not invalidate the existing local password.
- [ ] Google OAuth login works.
- [ ] Server/channel/category permission scenarios work.
- [ ] The official Voxpery community has no Leave Server action and rejects a direct leave request; members can still leave another server. Migration `049` backfills old unbanned accounts without changing existing roles or join dates; stored sessions see that membership after reload, new and Google sign-ins join, and banned accounts remain excluded.
- [ ] Invite links show the target server, enforce community rules acknowledgement when rules exist, and join into the expected server.
- [ ] Voice join/leave works.
- [ ] `docs/VOICE_RELEASE_SMOKE_TEST.md` completed and recorded as `GO` for voice behavior when the release touches voice, LiveKit/WebRTC, camera, screen share, audio settings, service worker caching, desktop runtime, or build output.
- [ ] `docs/VOICE_QUALITY_BENCHMARK.md` completed and recorded as `GO` when the release changes codec, bitrate, capture constraints, suppression tuning, VAD/gate thresholds, input gain, or LiveKit publish options.
- [ ] Voice access revocation works: kick, ban, moderator disconnect, and removing `Connect to Voice` immediately remove the affected user from the active voice room.
- [ ] With two web or desktop clients, a moderator server-mutes and server-deafens a participant: the participant cannot publish or subscribe, remains restricted after leaving and rejoining, switching voice channels in the same server, and reconnecting WebSocket/LiveKit. A regular member cannot clear either restriction; moderator unmute/undeafen restores voice without another call join, and the audit log has only the actual moderator actions.
- [ ] On web and desktop, right-click or keyboard-open your own voice participant row (`Shift+F10` or the Context Menu key). Only an already active server mute/deafen with the matching permission offers self-unmute/undeafen. The menu omits self move, disconnect, and server mute/deafen. Verify that personal mute/deafen remains independent, unauthorized requests are rejected, and successful releases appear in the audit log.
- [ ] Camera self-preview recovers after switching from an active voice channel to another chat, DM, or server and then returning, while the remote user keeps seeing the camera feed.
- [ ] Remote camera and screen-share tiles can be hidden and shown again without leaving voice; hiding media unsubscribes its remote publications for that viewer while normal microphone audio continues.
- [ ] In a call with at least five participants, local or remote speaking-state changes do not restart, mute, or interrupt watched screen-share audio; voice and stream audio remain independently audible.
- [ ] While self-deafened or server-deafened, remote participant speaking rings stay hidden in both the channel sidebar and voice stage; undeafening restores current speaking feedback without reconnecting.
- [ ] Sharing a window requests only that selected window's audio and excludes Voxpery's own browser surface; runtimes without selected-window audio support fall back to a silent window share rather than broadcasting unrelated system/call audio.
- [ ] Adding reactions to three consecutive messages keeps every reaction row below its own message on desktop and mobile; a user reading history keeps the same scroll anchor while a bottom-anchored user remains at the latest message.
- [ ] Screen share starts with one click (straight to the system picker) in Auto quality, and the sharer's tile menu switches between Auto, 1080p 60, 1080p 30 and 720p 60 without restarting the share; the upload stays within 8 Mbit/s.
- [ ] Hiding or minimizing the app pauses incoming remote video subscriptions while voice audio continues, and restoring visibility resumes video without replaying media-start cues.
- [ ] Moderation flows (kick/ban/timeout/clear-timeout) work.
- [ ] Timed-out members cannot send/edit server-channel messages or add new reactions until cleared or expired.
- [ ] Mobile server chat shows one visible message after send, including after the API response and WebSocket echo both arrive.
- [ ] Mobile Social/Friends list scrolls when the visible friend or request list exceeds the viewport.
- [ ] Safety moderation view shows open reports, active timeouts, and recent raid events.
- [ ] Repeated user/message report submissions for the same target do not create duplicate open reports, and rapid report spam returns `429`.
- [ ] Server Settings opens and remains scrollable on desktop; mobile still shows the desktop-only guidance instead of a broken settings modal.
- [ ] AutoMod rule create/edit/enable/disable/delete works and blocked messages do not persist or broadcast, including blocked keywords split with invisible zero-width/bidi characters.
- [ ] Raid protection records message bursts, invite spikes, and join burst signals in audit/moderation activity without exposing private secrets.
- [ ] Category overrides work for `View Channel`, `Send Messages`, `Connect to Voice`.
- [ ] Unread badges, per-channel mute, server mention notifications, DM notifications, and friend request notifications behave correctly across refresh, PWA, and desktop; clicking a background DM notification opens and visibly anchors its target (or the refreshed latest message) before clearing unread state.
- [ ] DM pins persist across refresh/login, pinned conversations stay above activity-sorted unpinned DMs, and a hidden DM returns only after explicit reopen or new message activity.
- [ ] Channel managers can create channels from the compact header menu, a category `+`, and the category context menu; non-managers see none of these controls.
- [ ] Appearance offers Default, Dark, Light, and Custom choices; Custom generates a readable palette from one valid hex color, the independent accent swatches/hex override theme buttons and highlights with readable foreground contrast, both preferences persist after reload, accent reset preserves the theme, and `Reset defaults` restores the original Voxpery palette without horizontal overflow on desktop or mobile.
- [ ] At 1920x1080 and a narrow desktop viewport, channel/Social and member/friend sidebars retain their default widths with no resize handles. Old saved custom panel widths have no effect after reload; mobile drawer/member-sheet behavior remains unchanged.
- [ ] Right-click and keyboard-open member and voice participant actions near the viewport edges, including a full moderator menu in a short window. Menus open below their source row or flip above, never covering it, and stay horizontally inside the owning panel; internal scrolling does not dismiss them, and the channel picker and volume slider remain usable. Escape returns focus to the row; a nested mobile member menu closes before the member sheet. Repeat on web and desktop.
- [ ] Open a profile with a long username, no avatar, a 190-character About me, and many roles. The larger avatar/text remain readable, content scrolls without horizontal overflow, and narrowing the window does not hide the open profile. Check Tab/Shift+Tab, Escape, and focus return on desktop and mobile; compact sidebar/message avatars retain their original sizes.
- [ ] Login, registration and idle application use do not open a notification opt-in banner or native permission prompt. With permission unset, wait longer than two minutes at 1920x1080, 1100x600 and a phone viewport; layout stays unchanged and search/composer remain usable.
- [ ] Open Settings > Communication and explicitly enable Browser/Desktop notifications. Only this action requests permission; opt-in persists after reload, opt-out disables delivery, and blocked/unsupported states remain accurate. Foreground and DND delivery guards are preserved. Repeat in the desktop app.
- [ ] On Android Chrome (real device or emulator) with notifications enabled, put Voxpery in the background and receive a direct message and a server mention: each shows a notification, the chat still receives the message, and tapping the notification opens that DM or channel. Repeat with every Voxpery tab closed: tapping opens a new window at the target.
- [ ] Web app is installable as a PWA; a normal reload (without `Ctrl+F5`) discovers the current release; the app shell and `/sw.js` require revalidation; and the service worker does not cache API, auth, WebSocket, or navigation responses.
- [ ] A tab opened before the deploy: after the deploy, opening an invite link, a legal page or an unknown address in it and opening the emoji picker work without the error screen (one automatic reload at most); in a voice call it shows "A new version of Voxpery is ready" instead and the call continues. Afterwards the browser's Cache Storage holds one `voxpery-static-<build>` cache.
- [ ] In a production voice call with noise suppression on, `/assets/rnnoise-worklet-simd-*.js` and `/assets/rnnoise-simd-*.wasm` load. Someone who only chats, or turned noise suppression off, never requests the `.wasm` file.
- [ ] Uploaded chat image attachments render inline after channel/server navigation and open only in the in-app preview modal on web and desktop, with no external tab/browser navigation.
- [ ] On web and desktop, clicking a ZIP attachment in chat starts a download with the expected filename; the saved archive opens and its contents match the uploaded file.
- [ ] Switch rapidly between two servers with distinct channels/categories, including a slow response and a return to a previously visited server: no channel or category from the other server appears, even briefly.
- [ ] Run `npm run test:e2e:ui-smoke` for the required `@core` basic feature checks: auth/account, invite/join, permissions, channel and DM messages/actions, Friends/requests, server profile/roles and voice readiness. CI keeps one worker and the existing lint/unit/build gates; it does not run the full visual matrix.
- [ ] Run `npm run test:e2e:mobile-smoke` for compact navigation, composer, member-sheet and Settings access. Detailed theme/media/layout regressions (`npm run test:e2e:ui-regressions`) run every night in `nightly-ui.yml`; check that the latest run on `main` passed, or start one by hand.
- [ ] Automated mobile web smoke completed for the release candidate or CI run, covering Social, DM, server chat, mobile composer actions, and the mobile member sheet.
- [ ] Browsers: in Chrome, Firefox, Brave (Shields on) and Opera, sign in, send a channel and a DM message, join voice with another participant and hear each other, and share a screen that the other participant sees. In Firefox, screen sharing carries no audio; check that the UI does not promise it. In Brave, check that the CAPTCHA on sign-up and the voice connection work with Shields on.

## 5) Desktop Smoke Tests (mandatory)

- [ ] Inspect normal/unread tray and taskbar icons at Windows 100%, 125%, 150% and 200% scaling, on light/dark taskbars. Small icons must match the master logo `apps/web/public/voxpery-logo.svg` (fox mask on a dark tile), without stretching or clipped ears/chin. Transparent margins, tray Show/Quit, unread feedback and original large installer icons still work. Restart or repin the updated application if Windows displays a cached old icon.
- [ ] Assign the microphone toggle to a supported letter, F key and modifier combination. Verify exactly one toggle per key press while focused, unfocused and minimized/in tray. Rebind, restart with the saved binding, clear, test an occupied shortcut and push-to-talk conflict, and confirm recording/pending saves cannot toggle or overwrite each other. Web copy must promise only focused-tab behavior, not system-wide delivery.

- [ ] Installer opens with Voxpery app name and icon (not default NSIS icon).
- [ ] App opens maximized by default and reaches login screen.
- [ ] After resize/unmaximize and restart, the desktop app restores the user's last size, position, and maximized state.
- [ ] Fresh desktop install enables `Launch on startup` by default, and disabling it from settings persists across restart.
- [ ] Windows startup launch keeps Voxpery in the background/tray, and opening it from the tray shows a maximized window.
- [ ] Production desktop build connects only to the official API and does not allow localhost API scopes.
- [ ] Desktop register screen renders CAPTCHA and new account registration succeeds when production CAPTCHA is enabled.
- [ ] With Voxpery closed, Google OAuth opens the browser, starts the desktop app via `voxpery://`, and completes sign-in without requiring a second callback click.
- [ ] With Voxpery already running, Google OAuth returns to and focuses the existing desktop instance.
- [ ] If the browser blocks automatic external-protocol navigation, the `Open Voxpery` fallback completes the same sign-in flow.
- [ ] The desktop callback response applies its branded CSS and automatic handoff script under a nonce-only CSP, and the response is never cached.
- [ ] OAuth cancellation/failure renders the branded responsive handoff state, and `Return to Voxpery` opens the desktop login error state without exposing tokens or raw provider errors.
- [ ] Repeating the same callback through native pending links, `getCurrent()`, and runtime events exchanges its one-time code only once.
- [ ] Session is restored after OAuth callback, the one-time code is not exchanged twice, and the user lands on the requested authenticated route.
- [ ] If updater artifacts are enabled, signing keys and updater pubkey are configured (see `docs/DESKTOP_RELEASE_HARDENING.md`).
- [ ] Desktop release workflow ran against the exact release tag/ref, with `smoke_checklist_confirmed=yes`.
- [ ] Production desktop releases used `platform=all`; single-platform workflow runs are recorded as test/hotfix-only.
- [ ] GitHub Release assets include `latest.json`, installer artifacts for the intended platforms, and matching `.sig` files for updater assets.
- [ ] The release was published without **Set as the latest release**, and marked as latest only after the installers for all three platforms, `latest.json` and the Flatpak were attached and production was deployed.
- [ ] Desktop release workflow artifact validation passed for every built platform.
- [ ] `latest.json` version matches the release tag and desktop app version.
- [ ] `latest.json` URLs point to assets on the same GitHub Release, not a draft-only, private, or unrelated artifact URL.
- [ ] Updater check shows a clear no-update state when no newer version is available.
- [ ] Updater check shows the available version when a newer signed release is available.
- [ ] Windows and macOS: a new release downloads by itself (at start, every hour, after sleep), never starting during a voice call; then one calm toast and the blue "Restart to update" appear in the bottom right corner. Clicking installs at once and opens the new version; settings still provides manual check/install.
- [ ] Windows and macOS: with a downloaded update, quit from the tray without clicking it. The update is installed, Voxpery does not open again by itself, the window keeps its size and position, and the next start is the new version. Shutting the computer down instead does not start the installer.
- [ ] Linux (.deb, .rpm): the corner offers "Install <version>"; the download starts with the click and quitting installs nothing.
- [ ] A background download that fails (disconnect the network) leaves the app working; the next check tries again.
- [ ] Desktop settings still exposes app updates, launch-on-startup, and tray-on-close controls when the web shell runs inside Tauri.
- [ ] Updater install path prepares the desktop runtime before install/relaunch.
- [ ] Failed updater check/install shows recoverable UI and does not leave settings stuck.
- [ ] Linux desktop test host has `xdg-desktop-portal` + (`xdg-desktop-portal-gtk` or `xdg-desktop-portal-kde`) and `pipewire` running.
- [ ] First voice join shows OS/browser microphone permission prompt when needed.
- [ ] On a Linux `.deb` build, the first voice join shows Voxpery's native microphone prompt; allowing it connects voice, denying it leaves voice disconnected, and retry offers the prompt again. No missing-portal message is shown for a generic capture failure.
- [ ] Voice join succeeds after permission grant.
- [ ] An account with missing or stale Terms, Privacy Notice, or KVKK versions sees the blocking legal review before app/voice data loads; all three links open, unchecked submission is disabled, acceptance unlocks the same session, refresh stays unlocked, and logout remains available.
- [ ] The call box shows a colored signal icon while connected; pointing at the channel name (or holding it on a phone) shows the ping in the same color, and from 120 ms it shows by itself.
- [ ] Voice join and leave cues are distinct enough to tell whether a member entered or left the channel.
- [ ] While already in a voice channel, remote camera and screen-share starts play distinct media cues; stopping camera or screen share stays silent, and joining a channel with existing remote media does not replay old media-start cues.
- [ ] Reconnecting state shows a clear one-time warning without disconnecting the user from the channel.
- [ ] Denying desktop microphone permission shows recovery guidance, opens OS privacy settings from Voice & Microphone, and succeeds after permission is restored and retried.
- [ ] Denying desktop camera permission shows OS-specific recovery guidance, opens OS privacy settings when supported, and succeeds after permission is restored and retried.
- [ ] Voice settings mic test with noise suppression on and `Noisy room` selected does not pass normal keyboard, mouse, fan, or breath noise as speech.
- [ ] Real production voice call with noise suppression on and `Noisy room` selected suppresses clap, keyboard, and room-noise bursts similarly to the local Docker build.
- [ ] Production web CSP includes `script-src 'wasm-unsafe-eval'` so RNNoise WebAssembly can compile under strict headers.
- [ ] Production web CSP `connect-src` does not include `localhost` or `127.0.0.1` loopback targets.
- [ ] Desktop release preflight confirms restrictive `object-src`, `base-uri`, `form-action`, `frame-ancestors`, and media CSP directives.
- [ ] During the real production voice call, after enabling `localStorage.setItem("voxperyVoiceDiagnostics", "1")` and reloading, DevTools `window.__VOXPERY_VOICE_DIAGNOSTICS__` reports `rnnoiseStatus: "ready"` and `aggressiveIsolation: true` when suppression is on.
- [ ] Unsent text restores independently after switching between two server channels and two DMs, survives reload/desktop restart for the same user, and is absent for another user on the same device.
- [ ] A successful send clears only that conversation's text draft; a failed send preserves it, and file attachments are never restored as persistent drafts.
- [ ] Desktop idle traffic follows [NETWORK_USAGE_BENCHMARK.md](NETWORK_USAGE_BENCHMARK.md): there is one WebSocket connection and no six-second friend-request polling.
- [ ] `docs/VOICE_SUPPRESSION_SMOKE_TEST.md` completed and recorded as `GO` when suppression, CSP, service workers, build output, or production deployment config changed.
- [ ] Voice join deny/error UX is understandable (no broken or stuck state).

## 6) Final Sign-off

- [ ] Changelog updated (`docs/CHANGELOG.md`).
- [ ] Deployment notes updated if needed (`docs/DEPLOYMENT.md`).
- [ ] Release notes draft prepared.
- [ ] Release notes mention validation scope and any intentionally skipped checks.
- [ ] Previous stable desktop installer artifacts remain available for manual rollback.
- [ ] If the decision is `NO-GO`, rollback or draft-release handling is documented before announcement.
- [ ] Approved to tag and publish.

## Sign-off

- QA / Maintainer:
- Final decision: `GO` / `NO-GO`
- Notes:
