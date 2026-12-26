import { useId, type MouseEvent, type ReactNode } from 'react'

/** One kind of request: its heading with the count, and a row for each. */
export default function RequestGroup({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  const id = useId()
  return (
    <section className="friends-group" aria-labelledby={id}>
      <h2 className="friends-group__title" id={id}>{title} <span className="friends-count">{count}</span></h2>
      <div className="friends-box">{children}</div>
    </section>
  )
}

export function RequestRow({ picture, name, note, onContextMenu, children }: {
  picture: ReactNode
  name: string
  note: ReactNode
  onContextMenu?: (event: MouseEvent<HTMLElement>) => void
  children: ReactNode
}) {
  return (
    <div className="request-row" onContextMenu={onContextMenu}>
      {picture}
      <div className="request-row__copy">
        <strong title={name}>{name}</strong>
        <span>{note}</span>
      </div>
      <div className="request-row__actions">{children}</div>
    </div>
  )
}
