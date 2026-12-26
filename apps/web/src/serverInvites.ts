import { dmApi, serverApi } from './api'
import { t } from './i18n'
import { resolveInviteBaseUrl } from './inviteLinks'
import { useAppStore } from './stores/app'
import { useAuthStore } from './stores/auth'
import { useToastStore } from './stores/toast'
import type { Server } from './types'

export function serverInviteLink(server: Pick<Server, 'invite_code'>): string {
  return `${resolveInviteBaseUrl()}/invite/${server.invite_code}`
}

/** Sends a server's invite link as a direct message, under the same rules and limits as one typed by hand. */
export async function sendServerInvite(server: Pick<Server, 'invite_code'>, userId: string) {
  const { token } = useAuthStore.getState()
  const channel = await dmApi.getOrCreateChannel(userId, token)
  await dmApi.sendMessage(channel.id, serverInviteLink(server), [], token)
}

/** The same from a person's menu, where the server's members may not have been loaded yet. */
export async function inviteToServer(server: Server, person: { id: string; username: string }) {
  const { pushToast } = useToastStore.getState()
  const names = { username: person.username, name: server.name }
  try {
    const { members } = await serverApi.get(server.id, useAuthStore.getState().token)
    if (members.some((member) => member.user_id === person.id)) {
      pushToast({ level: 'info', title: t('Already a member'), message: t('{{username}} is already in {{name}}.', names) })
      return
    }
    await sendServerInvite(server, person.id)
    pushToast({ level: 'info', title: t('Invite sent'), message: t('{{username}} got your invite to {{name}}.', names) })
  } catch (error) {
    pushToast({ level: 'error', title: t('Could not send the invite'), message: error instanceof Error ? error.message : t('Try again.') })
  }
}

/** The viewer's servers this person is not known to be in. */
export function serversToInviteTo(userId: string): Server[] {
  const { servers, membersByServerId, activeServerId, members } = useAppStore.getState()
  const known = (serverId: string) => serverId === activeServerId ? members : membersByServerId[serverId]
  return servers.filter((server) => server.invite_code && !known(server.id)?.some((member) => member.user_id === userId))
}
