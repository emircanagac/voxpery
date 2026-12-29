# Bots

A bot is an account run by software. It belongs to one server, signs in with a token, and reads and writes messages there like a member. Messages and member lists mark it with a **BOT** badge.

## Create a Bot

1. Open **Server settings > Bots**. Only the server owner sees this page.
2. Choose a username and select **Create bot**. Bots share the username rules and the namespace of people's accounts. A server can have up to 10 bots.
3. Copy the token. It is shown once; the server stores only a digest of it.

A new bot has the permissions of the `Everyone` role. To allow more, or to keep it out of a channel, give it roles and channel overrides like any member.

Anyone who has the token can act as the bot. Keep it out of source control, and use **Reset token** if it leaks. The old token stops working at once, and an open WebSocket connection that uses it closes within 30 seconds.

## Example

Save this as `bot.mjs`. It needs Node.js 24 and no packages, and answers `!ping` with `pong`:

```js
const API = process.env.VOXPERY_API ?? 'http://localhost:3001'
const TOKEN = process.env.VOXPERY_BOT_TOKEN

async function api(path, body) {
  const response = await fetch(API + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`)
  return response.json()
}

const me = await api('/api/bots/me')

function connect() {
  const socket = new WebSocket(API.replace(/^http/, 'ws') + '/ws', ['voxpery.auth', TOKEN])
  socket.onopen = async () => {
    const channels = await api(`/api/servers/${me.server_id}/channels`)
    const channel_ids = channels.filter((c) => c.channel_type === 'text').map((c) => c.id)
    socket.send(JSON.stringify({ type: 'Subscribe', data: { channel_ids } }))
    console.log(`${me.username} is listening in ${channel_ids.length} channel(s)`)
  }
  socket.onmessage = async ({ data }) => {
    const event = JSON.parse(data)
    if (event.type !== 'NewMessage') return
    const { channel_id, message } = event.data
    // Ignoring bots, itself included, keeps two bots from answering each other forever.
    if (message.author.is_bot || message.content !== '!ping') return
    await api(`/api/messages/${channel_id}`, { content: 'pong' }).catch(console.error)
  }
  socket.onclose = () => setTimeout(connect, 5000)
}

connect()
```

```bash
VOXPERY_API=https://api.example.com VOXPERY_BOT_TOKEN=vxb_... node bot.mjs
```

Subscribe again after `ServerChannelsUpdated` to follow channels created later.

## What a Bot Can Call

Send the token as `Authorization: Bearer vxb_...`. Every endpoint that is not listed here answers `401` to a bot token.

- `GET /api/bots/me`: the bot's `user_id` and `username`, and its `server_id`
- `GET /api/servers`, `GET /api/servers/:server_id`
- `GET /api/servers/:server_id/channels`
- `GET /api/servers/:server_id/channels/:channel_id/members`
- Everything under `/api/messages`: read, search, send, edit, delete, pins and reactions, as far as its roles allow. See [API.md](API.md#message-endpoints-server-channels).

On the [WebSocket](WEBSOCKET_EVENTS.md) a bot can use `Subscribe`, `Unsubscribe`, `Typing` and `Ping`; other messages are ignored. Authenticate with `Sec-WebSocket-Protocol: voxpery.auth,<token>` or the `Authorization` header.

Rate limits, AutoMod, timeouts and raid protection apply to bots as they do to people. Exempt a role in an AutoMod rule if a bot must post what the rule blocks.

## Limits

- Bots cannot upload files, join voice, send direct messages, be added as friends, or moderate members.
- Kicking or banning a bot ends its access for good. Delete it under **Server settings > Bots** and create a new one to bring it back.
- Deleting a bot deletes its messages. Deleting a server deletes its bots.
