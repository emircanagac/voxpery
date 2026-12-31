# WebSocket Events

Real-time transport for presence, channel updates, typing, and voice state.

## Connection

- Endpoint: `ws://HOST/ws` or `wss://HOST/ws`
- Auth:
  - Web: auth cookie
  - Desktop: `Sec-WebSocket-Protocol: voxpery.auth,<token>`
- Origin check:
  - Cookie-auth websocket upgrades require allowed origin.
- Connection rate limit: `3 / 10s` per user (Redis-backed)
- Incoming WS frame rate limit: `120 / 10s` per user (Redis-backed)
- Max incoming text frame size: `256 KB`

## Multi-Instance Delivery

- Backend instances publish broadcast and targeted user events to Redis Pub/Sub channel `voxpery:ws-events:v1`.
- Every instance also keeps a local `tokio::broadcast` stream for sockets connected to that process.
- Published events carry an instance origin ID so the publishing process does not deliver the Redis echo twice.
- Targeted user events, such as DM and friend updates, are delivered to local sockets and also published so other instances can deliver them to sockets they own.
- REST list endpoints that calculate online/offline from active socket maps are still instance-local until presence state is externalized.
- Voice session and presence state is shared between backend instances, so `/ws` needs no sticky routing when running multiple instances with voice enabled.

## Protocol Shape

All messages are JSON with `type` + `data`:

```json
{ "type": "Subscribe", "data": { "channel_ids": ["uuid"] } }
```

## Client -> Server Messages

### `Subscribe`

```json
{ "type": "Subscribe", "data": { "channel_ids": ["channel-uuid"] } }
```

Authorization:

- Server channels: requires effective `VIEW_SERVER` on that channel.
- DM channels: user must be a member of that DM channel.

Limits: duplicate and already-subscribed ids are ignored, at most 1,000 new ids are handled per message and 5,000 channels per connection. Ids outside the user's servers and DMs are dropped before the per-channel permission check. An account can keep at most 10 WebSocket connections open; further upgrades get `429`.

Slow clients: events addressed to one connection wait in a queue of at most 256 events, and a write the client does not take within 20 seconds closes the connection. A client that stops reading is disconnected instead of making the server buffer its events; on reconnect it reloads its state as usual.

Missed events: a connection that falls behind the shared event stream, or whose queue overflows, cannot know what it lost. The server closes it with code `1013`, and the client reconnects and reloads messages, servers, members, friends and voice state, so it never keeps showing stale data.

Session checks: the server re-checks the session of every open connection every 30 seconds, before handling a frame, and two seconds after a sign-out, a changed or reset password, or a newly linked Google account ended sessions of the user. A sign-in ended from another device (Settings > Security) is checked at once. A session that ended (sign-out, expiry, deleted account, outdated legal acknowledgement) closes the connection with `4001`. The client then asks the API whether its session is still good: if it is not, the user is taken to sign-in; if it is (this device got a new session), it reconnects. When the check itself cannot be answered because Redis or the database is unreachable, the connection stays open; after three unanswered checks in a row, or when a frame arrives meanwhile, it is closed without `4001` (`1013` from the periodic check) and the client reconnects as after any dropped connection. An upgrade attempted during such an outage gets `503`.

Heartbeat: the server sends every connection a ping frame and the text message `{"type":"Heartbeat","data":{}}` as soon as it is open and then every 15 seconds. Scripts in a browser never see ping frames, so the text message is how the client knows that a silent connection still works. A client that hears nothing at all for 40 seconds treats the connection as lost, shows "Connection lost. Reconnecting…" and connects again; an attempt that does not open within 20 seconds is given up too. The client starts this watch with the first `Heartbeat`, so it also works with a server older than 1.3.0, which sends none.

Reconnecting: while signed in the client never stops retrying a dropped connection. The first retry waits a random 0-3 seconds, so clients do not all return in the same instant after a server restart (a client in a voice channel that is online retries at once instead, inside the server's 10-second voice reconnect grace); later retries back off exponentially with 25% jitter up to 30 seconds and continue at that pace. Only close code `4001` stops it, when the session has really ended. A connection that stays down for more than 3 seconds shows a non-blocking "Connection lost. Reconnecting…" banner with a "Try now" button, and on return the client reloads its state as after any reconnect.

Server restart: a server that is stopping closes every connection with code `1012` and answers new handshakes with HTTP 503. Clients treat it like any other drop: they reconnect and reload their state. Voice is left as it is during the shutdown (no `VoiceStateUpdate` departure is sent); a client that was in a call sends `JoinVoice` again after reconnecting.

### `Unsubscribe`

```json
{ "type": "Unsubscribe", "data": { "channel_ids": ["channel-uuid"] } }
```

### `Typing`

```json
{ "type": "Typing", "data": { "channel_id": "uuid", "is_typing": true } }
```

Authorization:

- User must be allowed to subscribe to the channel.
- `is_typing: true` also needs what sending a message needs: `SEND_MESSAGES` and no active timeout in a server channel, and the peer's `dm_privacy` in a one-to-one DM.

Client behavior (web and desktop): while the draft has text the composer sends a start at most every 3 seconds (the server relays one per channel and connection in that time); it sends a stop after 5 seconds without input, when the draft empties, when the message is sent and when the conversation changes. Receivers show a start for 6 seconds unless it is renewed, drop it on a stop or on that member's `NewMessage`, and never show the viewer's own typing.

Note:

- There is no dedicated server-side typing throttle in WS handler today; clients should debounce.

### `JoinVoice`

```json
{
  "type": "JoinVoice",
  "data": {
    "channel_id": "voice-channel-uuid",
    "participant_sid": "PA_livekit-session"
  }
}
```

Authorization:

- Channel must be `voice`
- Effective channel permissions must include both:
  - `VIEW_SERVER`
  - `CONNECT_VOICE`

### `LeaveVoice`

```json
{ "type": "LeaveVoice", "data": null }
```

Only the connection that holds the user's voice session (the one whose `JoinVoice` was accepted last) can end it; a `LeaveVoice` from another tab or device of the same account is ignored. Once no connection holds it any more (its connection closed), a `LeaveVoice` from any of the user's connections ends it at once; the desktop app sends one after a restart when it was killed in a call. When that connection closes without `LeaveVoice`, the session survives for 10 seconds: a `JoinVoice` for the same channel from a new connection in that time continues it without any departure event. After the grace the session goes on while LiveKit still has the participant (a phone browser in the background), and a later `JoinVoice` for the same channel continues it the same way; the departure is published when LiveKit no longer has the participant, a session or access check fails, or right when the grace ends if LiveKit is not configured (see `docs/VOICE_SYSTEM.md`, Short Connection Drops).

### `SetVoiceControl`

```json
{
  "type": "SetVoiceControl",
  "data": {
    "target_user_id": "optional-uuid",
    "muted": false,
    "deafened": false,
    "screen_sharing": false,
    "camera_on": false,
    "reason": "optional moderator reason"
  }
}
```

Behavior:

- Without `target_user_id`, updates self voice controls.
- With `target_user_id`, server moderation controls apply (`MUTE_MEMBERS` / `DEAFEN_MEMBERS`). The target must be active in voice; voice actions are permission-gated rather than role-hierarchy-gated.
- A moderator reason is optional and limited to 500 characters. Server mute/deafen state is not changed unless the corresponding audit entry is persisted.

### `DisconnectVoiceMember`

```json
{
  "type": "DisconnectVoiceMember",
  "data": {
    "target_user_id": "uuid",
    "reason": "optional moderator reason"
  }
}
```

Requires `MUTE_MEMBERS`, `DEAFEN_MEMBERS`, or `MANAGE_SERVER`. The target must be active in voice. The affected channel and optional reason are recorded before the voice session is revoked.

### `MoveVoiceMember`

```json
{
  "type": "MoveVoiceMember",
  "data": {
    "request_id": "uuid",
    "target_user_id": "uuid",
    "channel_id": "destination-voice-channel-uuid",
    "reason": "optional moderator reason"
  }
}
```

Requires `MOVE_MEMBERS` or `MANAGE_SERVER` in both channels, and the moderator must be able to see them; a member they cannot moderate is reported like one who is not connected. Source and destination must be different voice channels in the same server, and the target must be able to join the destination. The request remains pending until the target sends `AcknowledgeVoiceMemberMove` after joining the destination LiveKit room. The target reuses its active authorized microphone capture when switching rooms, including from a background browser tab. The server retries briefly while the destination participant becomes visible, then verifies the room and authenticated identity, reconciles the authoritative LiveKit participant SID, and only then performs source cleanup and records audit success. The moderator receives `VoiceMemberMoveResult`; failures and timeouts are not audited as successful moves.

### `Ping`

```json
{ "type": "Ping", "data": { "sent_at_ms": 1234567890 } }
```

## Server -> Client Events

The server's `WsEvent` enum (`apps/server/src/ws/mod.rs`) is the source of truth. The web client mirrors it as the typed union `WsEvent` / `WsEventDataMap` in `apps/web/src/types/index.ts`, and CI (`.github/scripts/check-ws-event-sync.mjs`) fails when event names or payload fields differ.

### Channel/Message

- `NewMessage`
  - For server channels, delivered to sessions subscribed to the channel. For DMs and group DMs, delivered to every member's sessions, including the author's other sessions; DM reaction changes arrive the same way as `MessageUpdated`.
  - Payload: `channel_id`, `channel_type`, `message` and, when the author sent one, `client_request_id`. The author's sessions use that request id to replace their own pending copy, so a slow earlier send is never mistaken for a later one; other clients ignore it.
- `DmRead`
  - Targeted to the user who read the DM so other open sessions can clear the same unread badge.
  - Payload includes `channel_id`, `user_id`, and `last_read_message_id`.
- `ChannelRead`
  - Targeted to the user who read a server channel (`POST /api/notifications/channels/:channel_id/read`) so other open sessions clear the same unread and mention badges.
  - Payload: `channel_id`, `user_id`, and `last_read_at` (creation time of the last message read). Sent only when the read mark moved.
  - Missed `ChannelRead` events need no replay: clients reload `GET /api/notifications/state` after reconnecting, and when a page hidden for at least 15 seconds is shown again (a background tab or phone can miss events without its connection dropping). DM unread counts come back with the DM list, which reloads on the same occasions.
  - A client sends the read mark for an open channel only while its window has focus; a channel opened without focus (a clicked system notification, a return from the tray) is marked read as soon as the window gets focus.
  - After "Mark unread" the open channel sends no read mark until the user leaves it or marks it read (Shift+Esc): a mark scheduled just before (a channel opened less than a second earlier) is dropped, and a return to the window or a new message does not mark it read.
- `NotificationChoicesUpdated`
  - Targeted to the user who muted something, turned a mute off or chose a server's notification level, for all their open sessions.
  - Payload: `choices`, the same object that `PUT /api/notifications/mutes` returns. Nothing is sent when a timed mute ends: clients lift it themselves when `mute_seconds_left` has passed and then reload `GET /api/notifications/state` for the unread counts they left out.
- `VoiceChannelJoined`
  - Targeted to the sessions of a user who chose "Tell me when someone joins" for that voice channel; `PUT /api/notifications/channels/:channel_id/joins` in [API.md](API.md) lists when it is left out. Not sent during the first minute after the server started, when everybody in voice joins again.
  - Payload: `server_id`, `server_name`, `channel_id`, `channel_name` and `people` (`user_id`, `username`, `avatar_url`): who is in the channel now, the newcomer first, without invisible people.
  - Clients treat joins of the same channel within 60 seconds as one notice: the text of the card changes, but nothing sounds again.
- `MessageUpdated`
- `MessageDeleted`
  - For server channels, delivered to sessions subscribed to the channel. For DMs and group DMs, delivered to every member's sessions, including the author's other sessions.
  - Payloads: `MessageUpdated` carries `channel_id`, the full `message` and `viewer_id`; `MessageDeleted` carries `channel_id` and `message_id`.
  - No separate event tells about replies: a client updates the `reply_to` of loaded replies from the `MessageUpdated` or `MessageDeleted` of the message they answer.
  - `MessageUpdated` is sent for edits, reaction changes, and when the cards of linked pages (`link_previews`) are added or removed; a message without that field has no cards. Each reaction's `reacted` flag is computed for `viewer_id`, the user who made the change, and every recipient gets the same payload: that user's sessions take the flags as sent, while other clients keep their own `reacted` flags and use only the counts.
- `MessagePinUpdated` (`channel_id`, `message_id`, `pinned`)
  - Delivered like the message events above when a message is pinned or its pin is removed. Clients that show the pinned list update it.
- `Typing`

### Presence/User

- `PresenceUpdate` (`online`, `dnd`, `offline`)
  - Reaches the user's friends, the members of their servers and the members of their group conversations, like `UserUpdated`.
  - Sent when a user connects or disconnects, and when a connected user changes status. A status change made while the user has no open connection is only saved; it is announced when they connect.
  - Carries the user's current `status_message` (`{ text, expires_at }`), or `null` without one and whenever `status` is `offline`. No event is sent when a message ends; clients hide it at `expires_at`.
- `UserUpdated`
  - Sent when a user changes their name, avatar, banner, about text or status message. `status` is the presence others see, as in `PresenceUpdate`: `offline` for an invisible user, and then `status_message` is `null`. A user's own clients reload their profile for their real status.

### Friends

- `FriendUpdate`
  - Targeted to each affected user after request, accept, reject, cancel, or remove operations, and to the caller after blocking or unblocking someone. A blocked person receives it only when a friendship or pending request ended.
  - Clients refresh friend, request and block snapshots from this event, with reconnect, foreground, and a five-minute visible-session fallback for recovery; do not add short-interval polling.

### Direct Messages

- `DmChannelsUpdated` (`channel_id`)
  - Targeted to every current member, and to removed members, when a group DM is created, renamed or its membership changes, and to the other member of a one-to-one DM when that account is deleted. Never broadcast.
  - Clients reload their DM list; a group that is no longer listed is closed.
- `DmGroupRemoved` (`channel_id`)
  - Targeted only to somebody the owner removed from a group, just before `DmChannelsUpdated`, so an open app can say why the group is gone. Never sent for leaving on one's own.

### Server Membership / Roles / Channels

- `MemberJoined`
- `MemberLeft`
  - The removed member also receives it directly (kick, ban or leaving the server, including from another device), because removed accounts no longer pass the membership check for server broadcasts. Clients drop that server from their list when `user_id` is their own.
  - When a server is deleted, every former member receives `MemberLeft` with their own `user_id`, so the server disappears from their list.
  - The copy sent directly to the removed account carries `reason`: `left`, `kicked`, `banned` or `deleted`, so the client can explain what happened. Broadcasts to other members never include a reason.
- `MemberRoleUpdated`
- `MemberTimeoutUpdated`
  - `{ server_id, user_id, timed_out_until }`, broadcast to server members when a timeout is set or cleared (`timed_out_until: null`). Clients mark the member and close the composer for their own account until it ends. The reason is never broadcast.
- `ServerRolesUpdated`
- `ServerChannelsUpdated`
- `OwnershipTransferUpdated` (`server_id`)
  - An ownership offer was made, answered or withdrawn. Sent only to the owner who made it and the member it was made to, who reload it. A completed transfer also sends `ServerRolesUpdated` to every member.
- `ServerUpdated` (`server_id`, `name`, `icon_url`, `description`)
  - Sent to every member, the owner's other sessions included, when `PATCH /api/servers/:server_id` changes the server. It carries only what members can see; the invite code is not included.
  - Also sent when the invite link is reset. The event never carries the invite code; clients reload `GET /api/servers` to read it.

### Voice

- `VoiceStateUpdate`
  - `channel_id: null` means user left voice.
  - `previous_channel_id` (optional) is the channel the user left when leaving or switching channels.
  - Voice events are delivered per recipient: `VoiceStateUpdate`, `VoiceControlUpdate` and `ScreenShareViewerUpdate` only reach members who can currently view the voice channel involved. When a user moves from a channel the recipient can view into one they cannot, the recipient receives a leave event (`channel_id: null`, `previous_channel_id` set) instead of the new channel.
  - When a voice channel or its server is deleted, the leave events go to the members who could view the channel before the deletion.
  - `channel_active_since_ms` is the backend epoch millisecond timestamp for when the channel became non-empty. It is `null` on leave events.
  - A member receives their own voice state and control updates after leaving voice even without an active channel subscription; server membership is still checked before delivery.
- `VoiceControlUpdate`
  - `channel_id` names the voice channel the update concerns, so recipients are filtered by it even after the member has left.
  - `screen_sharing` and `camera_on` stay `false` while server moderation stops the member from publishing.
  - Includes combined and server-enforced flags:
    - `muted`
    - `deafened`
    - `server_muted`
    - `server_deafened`
    - `screen_sharing`
    - `camera_on`
    - `server_id`
  - `server_muted` and `server_deafened` come from the server membership and remain active across voice leave/rejoin, channel switches, and WebSocket reconnects. Self mute/deafen and camera/share state remain session controls.
  - A moderator's mute/deafen action updates the membership flags and audit log in one transaction. LiveKit participant permissions are then updated for an active participant; the next LiveKit token reads the same membership flags.
- `VoiceMemberMoveRequested`
  - Targeted event sent only to the moved member after the server validates a `MoveVoiceMember` request.
  - Includes `request_id`, `source_channel_id`, `channel_id`, `server_id`, and `actor_id`; only a client whose active voice session matches the source switches its LiveKit room.
- `VoiceMemberMoveResult`
  - Targeted to the moderator after destination LiveKit verification, failure, or timeout.
  - Includes `request_id`, `target_user_id`, `channel_id`, `success`, and a user-facing `message`.
- `VoiceMemberDisconnected` (`channel_id`)
  - Targeted to the member a moderator removed from voice with `DisconnectVoiceMember`, just before their session ends. A client in that call tells the user why it ended.
- `VoiceSessionMoved`
  - Targeted event sent only to the connection whose voice session another tab or device of the same account took over with its own `JoinVoice`.
  - Includes the `channel_id` that connection was in. The client leaves LiveKit locally without sending `LeaveVoice`, since the account is still in voice on the other device. If the new session is in another channel, the server also removes the old LiveKit participant from the previous room after 1.5 seconds.
- `ScreenShareViewerUpdate`
  - Reports an opt-in viewer's current watch state for one active screen-share publisher.
  - Includes `viewer_id`, `publisher_id`, `channel_id`, `server_id`, and `watching`.
  - Delivery is limited to members of the relevant server; the backend accepts updates only when both users are in the same voice channel and the publisher has an active share.
- `CameraViewerUpdate`
  - The same for a camera: `watching` is true while the viewer shows it enlarged (focus view or fullscreen), which their client reports with `SetCameraWatching` (`publisher_user_id`, `watching`). Merely receiving a camera does not count.

### Low-level

- `Pong`

## Voice + LiveKit Flow

1. Client requests `GET /api/webrtc/livekit-token`; the backend validates effective voice permissions.
2. Client connects to the LiveKit room and publishes its microphone only when server moderation permits it.
3. Client sends `JoinVoice` over WS only after the media connection succeeds.
4. Backend updates process-local `voice_sessions`, loads server voice restrictions from the membership row, and broadcasts voice state/control events. Explicit screen-share watch decisions also create short-lived viewer-presence entries so the stage can show who is watching without subscribing anyone else to media.
5. LiveKit owns the reconnect grace window, so temporary `Reconnecting` state keeps sidebar presence intact.
6. A final room `Disconnected` event sends `LeaveVoice` over the application WebSocket and clears local media state. A `DUPLICATE_IDENTITY` disconnect (the same account joined the room from another tab or device) clears local media state without sending `LeaveVoice`.
7. The signed LiveKit `participant_left` webhook idempotently clears the same backend voice session for suspended or unreachable clients. The participant SID prevents a delayed leave event from removing a newer rejoin. Backend WebSocket cleanup remains the fallback when both connections are lost: the voice session ends when the connection holding it closes, even if other tabs of the account stay connected.

## Security Notes

- `Subscribe` uses permission-aware channel access checks.
- Broadcast delivery performs current-access re-checks before sending channel events.
- `JoinVoice` uses permission-aware voice checks.
- LiveKit webhook payloads require a matching API-key issuer, HS256 signature, expiration, and raw-body SHA-256 claim before they can clear voice state.
- Voice state/control events are filtered by current server membership.
- Screen-share and camera viewer updates are accepted only for users in the same voice channel and are cleared when either participant leaves or the publisher stops that share or camera. The two are kept apart.

---

Last verified against code on 2026-08-07.
