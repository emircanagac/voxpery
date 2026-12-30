import { Fragment, type ReactNode } from 'react'
import { Users } from 'lucide-react'
import { formatDateTime } from '../dateFormat'
import type { GroupLine } from '../groupEvents'
import { tRich } from '../i18nRich'

const strong = (name: string | null) => <strong>{name}</strong>

function sentence({ kind, actor, members, newOwner }: GroupLine): ReactNode {
  if (kind === 'added') {
    if (members.length === 1) return tRich('{{actor}} added {{member}} to the group', { actor: strong(actor), member: strong(members[0]) })
    return tRich('{{actor}} added {{members}} and {{last}} to the group', {
      actor: strong(actor),
      members: members.slice(0, -1).map((name, index) => <Fragment key={name}>{index > 0 && ', '}{strong(name)}</Fragment>),
      last: strong(members[members.length - 1]),
    })
  }
  const member = strong(members[0])
  if (kind === 'removed') return tRich('{{member}} was removed from the group', { member })
  return newOwner
    ? tRich('{{member}} left the group. {{owner}} is the new owner', { member, owner: strong(newOwner) })
    : tRich('{{member}} left the group', { member })
}

/** A small line between the messages of a group: who was added, who left and who owns it now. */
export default function GroupEventLine({ line }: { line: GroupLine }) {
  return (
    <p className="group-event-line" title={formatDateTime(line.createdAt)} onContextMenu={(event) => event.stopPropagation()}>
      <Users size={14} aria-hidden="true" />
      <span>{sentence(line)}</span>
    </p>
  )
}
