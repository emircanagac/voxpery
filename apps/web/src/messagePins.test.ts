import { describe, expect, it } from 'vitest'
import { withPinUpdate } from './messagePins'

const message = (id: string) => ({ id })

describe('withPinUpdate', () => {
    const pins = [message('b'), message('a')]

    it('puts a newly pinned message first', () => {
        expect(withPinUpdate(pins, { message_id: 'c', pinned: true }, message('c'))).toEqual([message('c'), ...pins])
    })

    it('removes a pin and leaves the list alone when nothing changes', () => {
        expect(withPinUpdate(pins, { message_id: 'b', pinned: false }, undefined)).toEqual([message('a')])
        expect(withPinUpdate(pins, { message_id: 'x', pinned: false }, undefined)).toBe(pins)
        expect(withPinUpdate(pins, { message_id: 'a', pinned: true }, message('a'))).toBe(pins)
    })
})
