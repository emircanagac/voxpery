import { serverColor, serverLetters } from '../serverLetters'

/** Stands in for the picture of a server without one, and fills the box it is put in. */
export default function ServerLetters({ id, name }: { id: string; name: string }) {
  return (
    <span className="server-letters" style={{ backgroundColor: serverColor(id) }} aria-hidden="true">
      {serverLetters(name)}
    </span>
  )
}
