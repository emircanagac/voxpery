import { describe, expect, it } from 'vitest'
import type { GroupDmEvent } from './api/groupDms'
import { placeGroupLines } from './groupEvents'

const at = (value: string) => `2026-01-15T${value}`
const added = (member: string, created_at: string, actor = 'ece'): GroupDmEvent => ({ id: member, kind: 'added', actor, member, new_owner: null, created_at })
const left = (member: string, created_at: string, new_owner: string | null = null): GroupDmEvent => ({ id: member, kind: 'left', actor: null, member, new_owner, created_at })
const all = { hasOlder: false, hasNewer: false }
const messages = [{ created_at: at('12:00:00Z') }, { created_at: at('12:10:00Z') }]

describe('lines about the members of a group', () => {
  it('stand before the message they happened before, or after the last one', () => {
    const places = placeGroupLines([added('deniz', at('11:00:00Z')), added('can', at('12:05:00Z')), left('ece', at('12:20:00Z'), 'kerem')], messages, all)
    expect(places.get(0)?.before.map((line) => line.members)).toEqual([['deniz']])
    expect(places.get(1)?.before.map((line) => line.members)).toEqual([['can']])
    expect(places.get(1)?.after).toEqual([{ id: 'ece', kind: 'left', actor: null, members: ['ece'], newOwner: 'kerem', createdAt: at('12:20:00Z') }])
  })

  it('name people who were added together once', () => {
    const together = [added('deniz', at('12:20:00.000001Z')), added('can', at('12:20:00.000002Z')), added('ali', at('12:20:00.5Z'), 'kerem'), added('su', at('12:21:00Z'), 'kerem')]
    expect(placeGroupLines(together, messages, all).get(1)?.after.map((line) => [line.actor, line.members]))
      .toEqual([['ece', ['deniz', 'can']], ['kerem', ['ali']], ['kerem', ['su']]])
  })

  it('stay above the date of a later day', () => {
    const nextDay = [...messages, { created_at: '2026-01-18T12:00:00Z' }]
    const places = placeGroupLines([left('ali', at('12:30:00Z')), left('su', '2026-01-18T11:59:00Z')], nextDay, all)
    expect(places.get(2)?.beforeDay.map((line) => line.id)).toEqual(['ali'])
    expect(places.get(2)?.before.map((line) => line.id)).toEqual(['su'])
  })

  it('wait for messages that are not loaded', () => {
    const events = [left('old', at('11:00:00Z')), left('between', at('12:05:00Z')), left('new', at('13:00:00Z'))]
    const places = placeGroupLines(events, messages, { hasOlder: true, hasNewer: true })
    expect([...places.values()].flatMap((place) => [...place.beforeDay, ...place.before, ...place.after]).map((line) => line.id)).toEqual(['between'])
  })

  it('show in a group without messages', () => {
    expect(placeGroupLines([added('deniz', at('11:00:00Z'))], [], all).get(0)?.after).toHaveLength(1)
  })
})
