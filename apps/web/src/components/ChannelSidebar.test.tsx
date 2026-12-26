import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Channel, MemberInfo, Server } from '../api'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { useSocketStore } from '../stores/socket'
import { usePeopleStore } from '../stores/people'
import ChannelSidebar from './ChannelSidebar'

const server: Server = {
    id: 'server-1',
    name: 'Test Server',
    owner_id: 'owner-1',
    invite_code: 'test-server',
}

const voiceChannel: Channel = {
    id: 'voice-1',
    server_id: server.id,
    name: 'General',
    channel_type: 'voice',
    category: 'Voice',
    position: 0,
    my_permissions: 1 << 10,
}

const remoteMember: MemberInfo = {
    user_id: 'remote-1',
    username: 'a-very-long-remote-username',
    avatar_url: null,
    about_me: 'Here for voice nights.',
    role: 'member',
    status: 'online',
    role_color: null,
    account_created_at: '2025-01-03T12:00:00.000Z',
    server_joined_at: '2025-02-04T12:00:00.000Z',
    highest_role_position: 10,
}

const localMember: MemberInfo = {
    user_id: 'local-1',
    username: 'local-user',
    avatar_url: null,
    role: 'member',
    status: 'online',
    role_color: null,
    highest_role_position: 0,
}

describe('ChannelSidebar voice media presence', () => {
    beforeEach(() => {
        usePeopleStore.setState({ menu: null })
        localStorage.clear()
        useAppStore.getState().resetSessionState()
        useAuthStore.setState({
            token: 'token',
            user: {
                id: 'local-1',
                username: 'local-user',
                email: 'local@example.test',
                email_verified: true,
                status: 'online',
            },
            loggingOut: false,
        })
        useSocketStore.setState({ send: vi.fn() })
    })

    it('preserves the full channel name alongside its description in the tooltip', () => {
        const namedChannel = { ...voiceChannel, name: 'A long channel name that needs truncation', description: 'Discuss community events.' }
        useAppStore.setState({ servers: [server], activeServerId: server.id, channels: [namedChannel], activeChannelId: null })
        render(<ChannelSidebar channelCategories={['Voice']} />)
        expect(screen.getByText(namedChannel.name)).toHaveAttribute('title', `${namedChannel.name}\n${namedChannel.description}`)
    })

    it('shows camera and screen-share activity to a member outside the voice channel', () => {
        const voiceControls = {
            [remoteMember.user_id]: {
                muted: false,
                deafened: false,
                serverMuted: false,
                serverDeafened: false,
                screenSharing: true,
                cameraOn: true,
            },
        }
        useAppStore.setState({
            servers: [server],
            activeServerId: server.id,
            channels: [voiceChannel],
            activeChannelId: null,
            members: [localMember, remoteMember],
            membersByServerId: { [server.id]: [remoteMember] },
            voiceStates: { [remoteMember.user_id]: voiceChannel.id },
            voiceStateServerIds: { [remoteMember.user_id]: server.id },
            voiceControls,
            joinedVoiceChannelId: null,
        })

        render(
            <ChannelSidebar
                channelCategories={['Voice']}
                voiceControls={voiceControls}
            />,
        )

        expect(screen.getByText(remoteMember.username)).toBeVisible()
        expect(screen.getByLabelText(`${remoteMember.username} camera on`)).toBeVisible()
        expect(screen.getByLabelText(`${remoteMember.username} screen sharing`)).toHaveTextContent('LIVE')
        expect(useAppStore.getState().joinedVoiceChannelId).toBeNull()
    })

    it.each([
        { muted: true, deafened: false, serverMuted: false, serverDeafened: false },
        { muted: false, deafened: true, serverMuted: false, serverDeafened: false },
        { muted: false, deafened: false, serverMuted: true, serverDeafened: false },
        { muted: false, deafened: false, serverMuted: false, serverDeafened: true },
    ])('shows effective mute/deafen indicators for %j', (flags) => {
        const control = { ...flags, screenSharing: true, cameraOn: true }
        useAppStore.setState({ servers: [server], activeServerId: server.id, channels: [voiceChannel],
            members: [remoteMember], voiceStates: { [remoteMember.user_id]: voiceChannel.id },
            voiceStateServerIds: { [remoteMember.user_id]: server.id } })
        render(<ChannelSidebar voiceControls={{ [remoteMember.user_id]: control }} />)
        const byServer = flags.serverMuted || flags.serverDeafened
        expect(screen.getByRole('img', { name: `${remoteMember.username}: Muted by ${byServer ? 'server' : 'self'}` })).toBeVisible()
        if (flags.deafened || flags.serverDeafened) {
            expect(screen.getByRole('img', { name: `${remoteMember.username}: Deafened by ${flags.serverDeafened ? 'server' : 'self'}` })).toBeVisible()
        } else {
            expect(screen.queryByRole('img', { name: /Deafened by/ })).toBeNull()
        }
        expect(screen.getAllByRole('img')).toHaveLength(flags.deafened || flags.serverDeafened ? 2 : 1)
    })

    it('does not show remote speaking rings while the local listener is deafened', () => {
        const voiceControls = {
            'local-1': {
                muted: true,
                deafened: true,
                serverMuted: false,
                serverDeafened: false,
                screenSharing: false,
                cameraOn: false,
            },
            [remoteMember.user_id]: {
                muted: false,
                deafened: false,
                serverMuted: false,
                serverDeafened: false,
                screenSharing: false,
                cameraOn: false,
            },
        }
        useAppStore.setState({
            servers: [server],
            activeServerId: server.id,
            channels: [voiceChannel],
            members: [remoteMember],
            voiceStates: { [remoteMember.user_id]: voiceChannel.id },
            voiceStateServerIds: { [remoteMember.user_id]: server.id },
            voiceSpeakingUserIds: [remoteMember.user_id],
        })

        const { container } = render(
            <ChannelSidebar channelCategories={['Voice']} voiceControls={voiceControls} />,
        )

        expect(container.querySelector('.voice-participant-avatar.is-speaking')).toBeNull()
        expect(screen.getByText(remoteMember.username)).not.toHaveClass('is-speaking')
        expect(useAppStore.getState().voiceSpeakingUserIds).toEqual([remoteMember.user_id])
    })

    it('does not show channels from a previous server after switching', () => {
        const nextServer = { ...server, id: 'server-2', name: 'Second Server' }
        useAppStore.setState({
            servers: [server, nextServer],
            activeServerId: server.id,
            channels: [voiceChannel],
        })

        render(<ChannelSidebar channelCategories={['Voice']} />)
        expect(screen.getByText(voiceChannel.name)).toBeVisible()

        act(() => {
            useAppStore.getState().setActiveServer(nextServer.id)
            useAppStore.setState({ channels: [voiceChannel] })
        })
        expect(screen.queryByText(voiceChannel.name)).toBeNull()
    })

    it('opens the menu of a participant with the pointer and with the keyboard', () => {
        useAppStore.setState({
            servers: [server],
            activeServerId: server.id,
            channels: [voiceChannel],
            members: [remoteMember],
            voiceStates: { [remoteMember.user_id]: voiceChannel.id },
            voiceStateServerIds: { [remoteMember.user_id]: server.id },
        })
        render(<ChannelSidebar channelCategories={['Voice']} />)
        const participant = screen.getByRole('button', { name: `${remoteMember.username} in voice` })
        const place = { serverId: server.id, inVoice: true }

        fireEvent.contextMenu(participant, { button: 2, clientX: 40, clientY: 80 })
        const opened = usePeopleStore.getState().menu
        expect(opened).toMatchObject({ ...place, member: { user_id: remoteMember.user_id }, anchor: { point: { x: 40, y: 80 } } })
        expect(opened?.anchor.keyboard).toBeFalsy()

        fireEvent.keyDown(participant, { key: 'F10', shiftKey: true })
        expect(usePeopleStore.getState().menu).toMatchObject({ ...place, anchor: { keyboard: true } })
        expect(usePeopleStore.getState().menu?.anchor.trigger).toBe(participant)
    })

    it('gives every member a channel menu and the managing part only with permission', () => {
        useAppStore.setState({ servers: [server], activeServerId: server.id, channels: [voiceChannel], activeChannelId: null })
        const manage = { onRenameChannel: vi.fn(), onDeleteChannel: vi.fn() }
        const { rerender } = render(<ChannelSidebar channelCategories={['Voice']} canManageChannels={false} {...manage} />)
        const labels = () => {
            fireEvent.contextMenu(screen.getByText(voiceChannel.name))
            return screen.getAllByRole('menuitem').map((entry) => entry.textContent)
        }
        expect(labels()).toEqual(['Open chat', 'Mark as read', 'Mute channel', 'Copy channel link'])
        rerender(<ChannelSidebar channelCategories={['Voice']} canManageChannels {...manage} />)
        expect(labels()).toEqual(expect.arrayContaining(['Copy channel link', 'Edit channel', 'Delete channel…']))
        expect(screen.getByRole('menuitem', { name: 'Delete channel…' })).toHaveClass('danger')
    })

    it('opens the chat of a voice channel without joining it, also without the permission to connect', () => {
        const locked = { ...voiceChannel, my_permissions: 1 }
        useAppStore.setState({
            servers: [server], activeServerId: server.id, channels: [locked], channelsByServerId: { [server.id]: [locked] },
            activeChannelId: null, openVoiceChatId: null, serverUnreadByChannel: {},
        })
        render(<ChannelSidebar channelCategories={['Voice']} unreadByChannel={{ [locked.id]: 2 }} />)
        expect(screen.getByLabelText('2 unread messages')).toBeInTheDocument()
        fireEvent.click(screen.getByRole('button', { name: `Open the chat of ${locked.name}` }))
        expect(useAppStore.getState()).toMatchObject({ activeChannelId: locked.id, openVoiceChatId: locked.id, joiningVoiceChannelId: null })
    })

    it('offers compact, permission-aware channel creation controls', () => {
        const onOpenCreateChannel = vi.fn()
        const onOpenCreateCategory = vi.fn()
        useAppStore.setState({
            servers: [server],
            activeServerId: server.id,
            channels: [voiceChannel],
            activeChannelId: null,
        })

        const { container } = render(
            <ChannelSidebar
                channelCategories={['Voice']}
                canManageChannels
                onOpenCreateChannel={onOpenCreateChannel}
                onOpenCreateCategory={onOpenCreateCategory}
            />,
        )

        expect(container.querySelector('.channel-create-actions')).toBeNull()
        expect(screen.queryByRole('button', { name: 'Create channels and categories' })).toBeNull()
        const channelList = container.querySelector('.channel-list')
        expect(channelList).not.toBeNull()
        fireEvent.contextMenu(channelList!)
        fireEvent.click(screen.getByRole('menuitem', { name: 'Create category' }))
        expect(onOpenCreateCategory).toHaveBeenCalledTimes(1)

        fireEvent.click(screen.getByRole('button', { name: 'Create channel in Voice' }))
        expect(onOpenCreateChannel).toHaveBeenCalledWith('Voice')

        fireEvent.contextMenu(screen.getByRole('button', { name: 'Voice' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Create channel' }))
        expect(onOpenCreateChannel).toHaveBeenLastCalledWith('Voice')
    })

    it('does not expose channel creation controls without manage permission', () => {
        useAppStore.setState({
            servers: [server],
            activeServerId: server.id,
            channels: [voiceChannel],
            activeChannelId: null,
        })

        render(
            <ChannelSidebar
                channelCategories={['Voice']}
                canManageChannels={false}
                onOpenCreateChannel={vi.fn()}
                onOpenCreateCategory={vi.fn()}
            />,
        )

        expect(screen.queryByRole('button', { name: 'Create channels and categories' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'Create channel in Voice' })).toBeNull()
    })

})
