import { describe, expect, it } from 'vitest'
import { massMentionAtStart } from './massMention'
import { messageMentionsUser } from './pages/appLayoutModel'

describe('mentions', () => {
  it('notifies everyone for the words the server knows, as whole words', () => {
    for (const text of ['@everyone look', 'hey @here!', '(@HERE)', 'now @Everyone.']) expect(messageMentionsUser(text, 'ada'), text).toBe(true)
    for (const text of ['@all look', '@allison hi', 'bob@allmail.com', 'mail@here', '@hereafter', '@everyone_else']) {
      expect(messageMentionsUser(text, 'ada'), text).toBe(false)
    }
  })

  it('leaves out words the server broke up because the author may not use them', () => {
    expect(messageMentionsUser('@\u200Beveryone @\u200Bhere', 'ada')).toBe(false)
  })

  it('notifies a person by their whole name', () => {
    expect(messageMentionsUser('hi @Ada', 'ada')).toBe(true)
    expect(messageMentionsUser('hi @adam', 'ada')).toBe(false)
  })

  it('finds the part of the text to mark', () => {
    expect(massMentionAtStart('@here!', 'now ')).toBe('@here')
    expect(massMentionAtStart('@here', 'mail')).toBeNull()
    expect(massMentionAtStart('@hereafter')).toBeNull()
  })
})
