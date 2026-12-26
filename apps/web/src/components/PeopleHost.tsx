import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router'
import { friendApi } from '../api'
import { t } from '../i18n'
import { ROUTES } from '../routes'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { usePeopleStore } from '../stores/people'
import { useToastStore } from '../stores/toast'
import PersonDialogs, { type PersonDialog } from './PersonDialogs'
import PersonMenu from './PersonMenu'
import PersonProfile from './PersonProfile'

/** The one person menu and profile card of the app, with the questions they lead to. */
export default function PeopleHost() {
  const navigate = useNavigate()
  const menu = usePeopleStore((state) => state.menu)
  const profile = usePeopleStore((state) => state.profile)
  const [dialog, setDialog] = useState<PersonDialog | null>(null)

  const message = useCallback((userId: string) => {
    navigate(ROUTES.dm, { state: { openDmUserId: userId } })
  }, [navigate])

  const addFriend = useCallback(async (username: string) => {
    const { token } = useAuthStore.getState()
    try {
      await friendApi.sendRequest(username, token)
      useAppStore.getState().setFriends(await friendApi.list(token))
    } catch (error) {
      useToastStore.getState().pushToast({
        level: 'error',
        title: t('Add friend failed'),
        message: error instanceof Error ? error.message : t('Could not send friend request.'),
      })
    }
  }, [])

  return (
    <>
      {menu && <PersonMenu key={menu.member.user_id} target={menu} onMessage={message} onAddFriend={addFriend} onDialog={setDialog} />}
      {profile && <PersonProfile key={profile.member.user_id} target={profile} onMessage={message} onAddFriend={addFriend} onDialog={setDialog} />}
      {dialog && <PersonDialogs dialog={dialog} onClose={() => setDialog(null)} />}
    </>
  )
}
