import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router'
import { ROUTES } from '../routes'
import { usePeopleStore } from '../stores/people'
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

  return (
    <>
      {menu && <PersonMenu key={menu.member.user_id} target={menu} onMessage={message} onDialog={setDialog} />}
      {profile && <PersonProfile key={profile.member.user_id} target={profile} onMessage={message} onDialog={setDialog} />}
      {dialog && <PersonDialogs dialog={dialog} onClose={() => setDialog(null)} />}
    </>
  )
}
