import { describe, expect, it } from 'vitest'
import { conversationPath, conversationLink, parseConversationLink, parseConversationPath } from './conversationPaths'

const server = '11111111-1111-4111-8111-111111111111'
const channel = '22222222-2222-4222-8222-222222222222'
const message = '33333333-3333-4333-8333-333333333333'

describe('conversation paths', () => {
    it('builds channel and message addresses and links', () => {
        expect(conversationPath({ serverId: server, channelId: channel })).toBe(`/servers/${server}/${channel}`)
        expect(conversationPath({ serverId: server, channelId: channel, messageId: message })).toBe(`/servers/${server}/${channel}/${message}`)
        expect(conversationLink({ serverId: server, channelId: channel, messageId: message }, 'https://voxpery.com'))
            .toBe(`https://voxpery.com/servers/${server}/${channel}/${message}`)
    })

    it('reads them back', () => {
        expect(parseConversationPath(`/servers/${server}/${channel}`)).toEqual({ serverId: server, channelId: channel })
        expect(parseConversationPath(`/servers/${server}/${channel}/${message}/`)).toEqual({ serverId: server, channelId: channel, messageId: message })
    })

    it('ignores addresses that are not a conversation', () => {
        expect(parseConversationPath('/servers')).toBeNull()
        expect(parseConversationPath(`/servers/${server}`)).toBeNull()
        expect(parseConversationPath('/servers/a%20b/def')).toBeNull()
        expect(parseConversationPath('/servers/%E0%A4%A/def')).toBeNull()
        expect(parseConversationPath(`/servers/${'x'.repeat(65)}/def`)).toBeNull()
        expect(parseConversationPath(`/servers/${server}/${channel}/${message}/extra`)).toBeNull()
        expect(parseConversationPath(`/social/${server}/${channel}`)).toBeNull()
    })

    it('reads links to a channel of this instance only', () => {
        expect(parseConversationLink(`${window.location.origin}/servers/${server}/${channel}`)).toEqual({ serverId: server, channelId: channel })
        expect(parseConversationLink(`https://elsewhere.example/servers/${server}/${channel}`)).toBeNull()
        expect(parseConversationLink(`${window.location.origin}/invite/abc`)).toBeNull()
    })
})
