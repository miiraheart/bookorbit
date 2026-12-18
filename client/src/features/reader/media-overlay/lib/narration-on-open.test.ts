import { describe, expect, it } from 'vitest'
import { showsNarrationPlayerOnOpen, type NarrationOnOpen } from './narration-on-open'

const base: NarrationOnOpen = { narrationAvailable: true, openFailed: false, sessionOpen: false, speechActive: false }

describe('showsNarrationPlayerOnOpen', () => {
  it.each<[string, Partial<NarrationOnOpen>, boolean]>([
    ['a book with built-in narration', {}, true],
    ['a book without narration', { narrationAvailable: false }, false],
    ['the book failed to open', { openFailed: true }, false],
    ['a narration session is already open (another book or this one)', { sessionOpen: true }, false],
    ['read aloud (TTS) is running', { speechActive: true }, false],
  ])('%s', (_, change, expected) => {
    expect(showsNarrationPlayerOnOpen({ ...base, ...change })).toBe(expected)
  })
})
