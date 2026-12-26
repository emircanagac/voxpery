/** Widths of the bars in percent, so that the rows look like text and not like a table. */
const WIDTHS = [62, 48, 74, 55, 68, 44, 58, 70]

type RowKind = 'channel' | 'person' | 'message' | 'dm' | 'friend'

/** Grey rows in the size of the real ones, shown until these arrive. */
export default function SkeletonRows({ kind, count, title = false }: { kind: RowKind; count: number; title?: boolean }) {
  const twoLines = kind !== 'channel' && kind !== 'person'
  return (
    <div className={`skeleton skeleton--${kind}`} aria-hidden="true">
      {title && <div className="skeleton__title"><i /></div>}
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="skeleton__row">
          <i className="skeleton__mark" />
          <span>
            <i style={{ width: `${WIDTHS[index % WIDTHS.length] * (twoLines ? 0.4 : 1)}%` }} />
            {twoLines && <i style={{ width: `${WIDTHS[(index + 3) % WIDTHS.length]}%` }} />}
          </span>
        </div>
      ))}
    </div>
  )
}

/** A conversation whose channel is not known yet. */
export function SkeletonConversation() {
  return (
    <div className="chat-area" aria-hidden="true">
      <div className="chat-header"><span className="skeleton skeleton__heading"><i /></span></div>
      <div className="chat-messages"><SkeletonRows kind="message" count={8} /></div>
    </div>
  )
}
