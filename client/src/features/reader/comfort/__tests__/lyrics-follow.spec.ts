import { describe, expect, it } from 'vitest'
import { decideFollow, followCause, type FollowAction, type FollowCause, type FollowState, type WordBox } from '../lib/lyrics-follow'

const VIEW = 800
const TARGET = 2000
const PENDING = 3000

function state(overrides: Partial<FollowState>): FollowState {
  return {
    paused: false,
    cause: 'measure',
    tall: true,
    viewport: VIEW,
    ratio: 0.45,
    maxScroll: 10_000,
    scrollTop: 2400,
    pending: null,
    previousTarget: TARGET - 60,
    target: TARGET,
    word: null,
    ...overrides,
  }
}

const IN_VIEW_AT_SCROLL: WordBox = { top: 2400 + 300, bottom: 2400 + 340 }
const BELOW_VIEW: WordBox = { top: 5000, bottom: 5040 }
const AT_SENTENCE_TOP: WordBox = { top: TARGET + 60, bottom: TARGET + 100 }

describe('lyrics follow decision', () => {
  it.each<[string, Partial<FollowState>, FollowAction]>([
    ['paused: nothing moves', { paused: true, cause: 'line' }, { kind: 'none' }],
    ['no target yet: nothing moves', { cause: 'chapter', target: null }, { kind: 'none' }],
    ['new chapter: jump to the line', { cause: 'chapter', tall: false }, { kind: 'scroll', top: TARGET, smooth: false }],
    ['resume: jump to the line', { cause: 'resume', tall: false, pending: PENDING }, { kind: 'scroll', top: TARGET, smooth: false }],
    ['new line: glide to the line', { cause: 'line', tall: false }, { kind: 'scroll', top: TARGET, smooth: true }],
    ['resize or position: glide to the line', { cause: 'layout', tall: false }, { kind: 'scroll', top: TARGET, smooth: true }],
    ['new tall line, word at its top: glide to the line', { cause: 'line', word: AT_SENTENCE_TOP }, { kind: 'scroll', top: TARGET, smooth: true }],
    [
      'new tall line, word below the view: glide to the word',
      { cause: 'line', word: BELOW_VIEW },
      { kind: 'scroll', top: 5000 - VIEW * 0.45, smooth: true },
    ],
    [
      'tall resume, word below the view: jump to the word',
      { cause: 'resume', word: BELOW_VIEW },
      { kind: 'scroll', top: 5000 - VIEW * 0.45, smooth: false },
    ],
    ['no previous target: jump to the line', { cause: 'measure', previousTarget: null }, { kind: 'scroll', top: TARGET, smooth: false }],
    ['short line remeasured: jump to the line', { tall: false }, { kind: 'scroll', top: TARGET, smooth: false }],
    ['short line remeasured mid glide: re-aim the glide', { tall: false, pending: PENDING }, { kind: 'scroll', top: TARGET, smooth: true }],
    ['short line, same target: nothing moves', { tall: false, previousTarget: TARGET }, { kind: 'none' }],
    ['short line, new word: nothing moves', { tall: false, cause: 'word', previousTarget: TARGET, word: BELOW_VIEW }, { kind: 'none' }],
    ['tall line remeasured: shift by the delta', {}, { kind: 'shift', delta: 60, pending: null }],
    ['tall line remeasured mid glide: shift, glide on to the shifted end', { pending: PENDING }, { kind: 'shift', delta: 60, pending: PENDING + 60 }],
    ['tall line, same target: nothing moves', { previousTarget: TARGET }, { kind: 'none' }],
    ['tall line, word in view: nothing moves', { cause: 'word', previousTarget: TARGET, word: IN_VIEW_AT_SCROLL }, { kind: 'none' }],
    [
      'tall line, word below: glide to the word',
      { cause: 'word', previousTarget: TARGET, word: BELOW_VIEW },
      { kind: 'scroll', top: 5000 - VIEW * 0.45, smooth: true },
    ],
    [
      'tall line, word in view where the glide lands: glide on',
      { cause: 'word', previousTarget: TARGET, pending: PENDING, word: { top: PENDING + 300, bottom: PENDING + 340 } },
      { kind: 'none' },
    ],
    [
      'tall line, new word and a remeasure, word in view after the shift: shift',
      { cause: 'word', word: { top: 2400 + 360, bottom: 2400 + 400 } },
      { kind: 'shift', delta: 60, pending: null },
    ],
    [
      'word near the end: stop where the chapter ends',
      { cause: 'word', previousTarget: TARGET, maxScroll: 4000, word: BELOW_VIEW },
      { kind: 'scroll', top: 4000, smooth: true },
    ],
    ['word near the start: never above the chapter', { cause: 'line', word: { top: -100, bottom: -60 } }, { kind: 'scroll', top: 0, smooth: true }],
  ])('%s', (_name, overrides, expected) => {
    expect(decideFollow(state(overrides))).toEqual(expected)
  })

  const causes: FollowCause[] = ['chapter', 'resume', 'line', 'layout', 'word', 'measure']
  const combinations = causes.flatMap((cause) =>
    [false, true].flatMap((paused) =>
      [false, true].flatMap((tall) =>
        [null, PENDING].flatMap((pending) =>
          [null, TARGET, TARGET - 60].flatMap((previousTarget) =>
            [null, IN_VIEW_AT_SCROLL, BELOW_VIEW, AT_SENTENCE_TOP].map((word) => state({ cause, paused, tall, pending, previousTarget, word })),
          ),
        ),
      ),
    ),
  )

  it('covers every combination of cause, pause, tall line, glide in flight, target move and word', () => {
    expect(combinations).toHaveLength(6 * 2 * 2 * 2 * 3 * 4)
  })

  it('never moves while she has paused the follow', () => {
    for (const s of combinations.filter((c) => c.paused)) expect(decideFollow(s)).toEqual({ kind: 'none' })
  })

  it('never lets a measurement or a word cancel a glide in flight with a jump', () => {
    const inFlight = combinations.filter(
      (c) => !c.paused && c.pending !== null && c.previousTarget !== null && (c.cause === 'measure' || c.cause === 'word'),
    )
    const jumps = inFlight.filter((s) => {
      const action = decideFollow(s)
      return (action.kind === 'scroll' && !action.smooth) || (action.kind === 'shift' && action.pending !== s.pending! + action.delta)
    })
    expect(inFlight.length).toBeGreaterThan(0)
    expect(jumps).toEqual([])
  })

  it('keeps the spoken word comfortably in view after a new word in a tall line', () => {
    for (const s of combinations.filter((c) => !c.paused && c.tall && c.cause === 'word' && c.word && c.previousTarget !== null)) {
      const action = decideFollow(s)
      const landing =
        action.kind === 'scroll' ? action.top : action.kind === 'shift' ? (action.pending ?? s.scrollTop + action.delta) : (s.pending ?? s.scrollTop)
      expect(s.word!.top).toBeGreaterThanOrEqual(landing + VIEW * 0.1)
      expect(s.word!.bottom).toBeLessThanOrEqual(landing + VIEW * 0.8)
    }
  })

  it.each<[Parameters<typeof followCause>[0], FollowCause]>([
    [{ chapter: true, paused: true, line: true, layout: true, word: true }, 'chapter'],
    [{ chapter: false, paused: true, line: true, layout: true, word: true }, 'resume'],
    [{ chapter: false, paused: false, line: true, layout: true, word: true }, 'line'],
    [{ chapter: false, paused: false, line: false, layout: true, word: true }, 'layout'],
    [{ chapter: false, paused: false, line: false, layout: false, word: true }, 'word'],
    [{ chapter: false, paused: false, line: false, layout: false, word: false }, 'measure'],
  ])('names the strongest change %j as %s', (changed, cause) => {
    expect(followCause(changed)).toBe(cause)
  })
})
