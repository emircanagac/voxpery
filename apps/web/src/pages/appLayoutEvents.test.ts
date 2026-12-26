import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MemberInfo } from '../api'
import { useAppStore } from '../stores/app'
import { handleAppLayoutEvent } from './appLayoutEvents'

type Context = Parameters<typeof handleAppLayoutEvent>[1]

const initialState = useAppStore.getState()
const member = (overrides: Partial<MemberInfo> = {}): MemberInfo => ({
    user_id: 'u1', username: 'kai', avatar_url: null, role: 'member', status: 'online', role_color: null, ...overrides,
})

function context(activeServerId: string): Context {
    return {
        activeServerIdRef: { current: activeServerId },
        activeChannelIdRef: { current: null },
        chatChannelIdRef: { current: null },
        channelServerMapRef: { current: {} },
        messagesByChannelRef: { current: {} },
        isHistorical: vi.fn(() => false),
        onMessageBelowHistory: vi.fn(),
        onHistoryMessageDeleted: vi.fn(),
        tokenRef: { current: null },
        user: { id: 'me' },
        send: vi.fn(),
        pushToast: vi.fn(),
    } as unknown as Context
}

function voiceControl(serverMuted: boolean, serverDeafened = false) {
    return {
        type: 'VoiceControlUpdate',
        data: {
            user_id: 'u1', server_id: 'server-1', channel_id: 'voice-1', muted: serverMuted, deafened: serverDeafened,
            server_muted: serverMuted, server_deafened: serverDeafened, screen_sharing: false, camera_on: false,
        },
    } as Parameters<typeof handleAppLayoutEvent>[0]
}

describe('handleAppLayoutEvent NewMessage while an older page is loaded', () => {
    it('counts the message instead of adding it below the old ones', () => {
        const ctx = { ...context('server-1'), isViewActive: true, setMessages: vi.fn(), mutedServerIds: [], mutedChannelIds: [] }
        ctx.chatChannelIdRef.current = 'text-1'
        ctx.isHistorical = vi.fn((channelId: string) => channelId === 'text-1')
        const message = { id: 'm1', channel_id: 'text-1', content: 'hi', created_at: '2026-12-24T10:00:00Z', author: { user_id: 'u1', username: 'kai' } }
        handleAppLayoutEvent({ type: 'NewMessage', data: { channel_id: 'text-1', message } } as Parameters<typeof handleAppLayoutEvent>[0], ctx)
        expect(ctx.setMessages).not.toHaveBeenCalled()
        expect(ctx.messagesByChannelRef.current['text-1']).toBeUndefined()
        expect(ctx.onMessageBelowHistory).toHaveBeenCalledOnce()
    })

    it('counts a message of the open voice channel as unread while its chat is closed', () => {
        const ctx = { ...context('server-1'), isViewActive: true, setMessages: vi.fn(), mutedServerIds: [], mutedChannelIds: [], channels: [], channelsByServerId: {}, incrementServerUnread: vi.fn() }
        ctx.activeChannelIdRef.current = 'voice-1'
        ctx.channelServerMapRef.current = { 'voice-1': 'server-1' }
        const message = { id: 'm1', channel_id: 'voice-1', content: 'hi', created_at: '2026-12-24T10:00:00Z', author: { user_id: 'u1', username: 'kai' } }
        const event = { type: 'NewMessage', data: { channel_id: 'voice-1', message } } as Parameters<typeof handleAppLayoutEvent>[0]
        handleAppLayoutEvent(event, ctx)
        expect(ctx.setMessages).not.toHaveBeenCalled()
        expect(ctx.incrementServerUnread).toHaveBeenCalledWith('voice-1')

        ctx.chatChannelIdRef.current = 'voice-1'
        ctx.incrementServerUnread.mockClear()
        handleAppLayoutEvent(event, ctx)
        expect(ctx.setMessages).toHaveBeenCalledOnce()
    })
})

describe('handleAppLayoutEvent VoiceMemberDisconnected', () => {
    afterEach(() => useAppStore.setState(initialState, true))

    it('tells only the session that was in that call', () => {
        const event = { type: 'VoiceMemberDisconnected', data: { channel_id: 'voice-1' } } as Parameters<typeof handleAppLayoutEvent>[0]
        const idle = context('server-1')
        handleAppLayoutEvent(event, idle)
        expect(idle.pushToast).not.toHaveBeenCalled()

        useAppStore.setState({ joinedVoiceChannelId: 'voice-1' })
        const inCall = context('server-1')
        handleAppLayoutEvent(event, inCall)
        expect(inCall.pushToast).toHaveBeenCalledOnce()
    })
})

describe('handleAppLayoutEvent VoiceControlUpdate', () => {
    afterEach(() => useAppStore.setState(initialState, true))

    it('keeps a server mute given in voice on the member, so the menu can lift it after they leave', () => {
        useAppStore.setState({ members: [member()], membersByServerId: { 'server-1': [member()] } })
        handleAppLayoutEvent(voiceControl(true), context('server-1'))
        expect(useAppStore.getState().members[0]).toMatchObject({ voice_server_muted: true, voice_server_deafened: false })
        expect(useAppStore.getState().membersByServerId['server-1'][0].voice_server_muted).toBe(true)

        handleAppLayoutEvent(voiceControl(false), context('server-1'))
        expect(useAppStore.getState().members[0].voice_server_muted).toBe(false)
    })

    it('leaves the open server list alone for an event of another server', () => {
        useAppStore.setState({ members: [member()], membersByServerId: { 'server-1': [member()] } })
        handleAppLayoutEvent(voiceControl(true), context('server-2'))
        expect(useAppStore.getState().members[0].voice_server_muted).toBeUndefined()
        expect(useAppStore.getState().membersByServerId['server-1'][0].voice_server_muted).toBe(true)
    })
})
