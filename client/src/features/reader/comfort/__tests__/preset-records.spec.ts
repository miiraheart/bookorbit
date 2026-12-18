import { describe, expect, it } from 'vitest'
import {
  COMFORT_PRESET_SETTING_KEYS,
  EPUB_COMFORT_DEFAULTS,
  EPUB_READER_DEFAULTS,
  type ComfortPresetId,
  type ComfortPresetValue,
} from '@bookorbit/types'
import { sanitizeEpubComfortSettings } from '../../shared/lib/sanitize-epub-comfort'
import { sanitizeBookDelta, sanitizeDefaultSettings } from '../../shared/lib/sanitize-reader-settings'
import { comfortPreset } from '../lib/presets'
import { activePresets, prunePresets, turnPresetOff, turnPresetOn, type PresetChange, type PresetState } from '../lib/preset-records'

type Values = Record<string, ComfortPresetValue>

const { customThemes: _themes, ...comfortStart } = EPUB_COMFORT_DEFAULTS
const START: Values = { ...EPUB_READER_DEFAULTS, ...comfortStart } as unknown as Values

function presetValues(id: ComfortPresetId, values: Values): Values {
  const preset = comfortPreset(id, { fontSize: values.fontSize as number })
  return { ...preset.look, ...preset.comfort } as Values
}

function apply(state: PresetState, change: PresetChange): PresetState {
  const records = { ...state.records }
  for (const [id, record] of Object.entries(change.records) as [ComfortPresetId, PresetState['records'][ComfortPresetId] | null][]) {
    if (record) records[id] = record
    else delete records[id]
  }
  return { values: { ...state.values, ...change.values }, records }
}

/** An edit to a key both presets set, and one to a key only Dyslexia sets; neither equals a preset value. */
const EDITS = {
  shared: { key: 'fontFamily', value: 'Lexend' },
  single: { key: 'paragraphSpacing', value: 1.4 },
} as const

type Step = { on: ComfortPresetId } | { off: ComfortPresetId } | { edit: keyof typeof EDITS }

const STEPS: Step[] = [{ on: 'dyslexia' }, { off: 'dyslexia' }, { on: 'adhd' }, { off: 'adhd' }, { edit: 'shared' }, { edit: 'single' }]

function* sequences(length: number): Generator<Step[]> {
  if (length === 0) {
    yield []
    return
  }
  for (const head of sequences(length - 1)) for (const step of STEPS) yield [...head, step]
}

/**
 * The reference: per key a stack of layers. Turning a preset on pushes its value, turning it off
 * removes its layer, and an edit replaces the whole stack, so the edit is what any later turn-off
 * falls back to.
 */
class Model {
  stacks = new Map<string, { source: string; value: ComfortPresetValue }[]>()
  on: ComfortPresetId[] = []

  constructor(private readonly start: Values) {}

  value(key: string): ComfortPresetValue {
    const stack = this.stacks.get(key)
    return stack?.length ? stack[stack.length - 1]!.value : this.start[key]!
  }

  values(): Values {
    const out = { ...this.start }
    for (const key of this.stacks.keys()) out[key] = this.value(key)
    return out
  }

  turnOn(id: ComfortPresetId, presetValuesNow: Values) {
    if (this.on.includes(id)) return
    this.on.push(id)
    for (const [key, value] of Object.entries(presetValuesNow)) {
      const stack = this.stacks.get(key) ?? [{ source: 'start', value: this.start[key]! }]
      stack.push({ source: id, value })
      this.stacks.set(key, stack)
    }
  }

  turnOff(id: ComfortPresetId) {
    if (!this.on.includes(id)) return
    this.on = this.on.filter((other) => other !== id)
    for (const stack of this.stacks.values()) {
      const index = stack.findIndex((layer) => layer.source === id)
      if (index >= 0) stack.splice(index, 1)
    }
  }

  edit(key: string, value: ComfortPresetValue) {
    this.stacks.set(key, [{ source: 'edit', value }])
  }
}

function run(steps: Step[]) {
  let state: PresetState = { values: { ...START }, records: {} }
  const model = new Model(START)
  for (const step of steps) {
    if ('on' in step) {
      const values = presetValues(step.on, state.values)
      model.turnOn(step.on, values)
      state = apply(state, turnPresetOn(state, step.on, values))
    } else if ('off' in step) {
      model.turnOff(step.off)
      state = apply(state, turnPresetOff(state, step.off))
    } else {
      const { key, value } = EDITS[step.edit]
      model.edit(key, value)
      state = { ...state, values: { ...state.values, [key]: value } }
    }
  }
  return { state, model }
}

describe('comfort preset records', () => {
  it('matches the layered reference after every sequence of up to six steps', () => {
    let checked = 0
    const mismatches: { steps: Step[]; got: unknown; want: unknown }[] = []
    for (let length = 1; length <= 6; length++) {
      for (const steps of sequences(length)) {
        const { state, model } = run(steps)
        const got = { values: state.values, on: [...activePresets(state)].sort(), leftover: model.on.length === 0 ? state.records : {} }
        const want = { values: model.values(), on: [...model.on].sort(), leftover: {} }
        if (JSON.stringify(got) !== JSON.stringify(want)) mismatches.push({ steps, got, want })
        checked++
      }
    }
    expect(mismatches.slice(0, 3)).toEqual([])
    expect(checked).toBe(55986)
  })

  it('gives back the starting values once both presets are off, whichever goes first', () => {
    for (const first of ['dyslexia', 'adhd'] as const) {
      const { state } = run([{ on: 'dyslexia' }, { on: 'adhd' }, { off: first }, { off: first === 'dyslexia' ? 'adhd' : 'dyslexia' }])
      expect(state.values).toEqual(START)
      expect(state.records).toEqual({})
    }
  })

  it('keeps an edit made between the two presets when the older one goes first', () => {
    const { state } = run([{ on: 'dyslexia' }, { edit: 'shared' }, { on: 'adhd' }, { off: 'dyslexia' }, { off: 'adhd' }])
    expect(state.values.fontFamily).toBe('Lexend')
  })

  it('stamps the order from the records, not the clock, and breaks a tie by preset', () => {
    const values = presetValues('adhd', START)
    const change = turnPresetOn({ values: START, records: {} }, 'adhd', values)
    expect(change.records.adhd?.order).toBe(1)
    const tied: PresetState = {
      values: { ...START, ...presetValues('dyslexia', START), ...values },
      records: {
        dyslexia: { order: 1, keys: { fontFamily: { before: START.fontFamily!, set: presetValues('dyslexia', START).fontFamily! } } },
        adhd: { order: 1, keys: { fontFamily: { before: presetValues('dyslexia', START).fontFamily!, set: values.fontFamily! } } },
      },
    }
    const off = apply(tied, turnPresetOff(tied, 'dyslexia'))
    expect(off.values.fontFamily).toBe(values.fontFamily)
    expect(apply(off, turnPresetOff(off, 'adhd')).values.fontFamily).toBe(START.fontFamily)
  })

  it('does nothing when a preset is turned on twice or off while off', () => {
    const on = run([{ on: 'adhd' }]).state
    expect(turnPresetOn(on, 'adhd', presetValues('adhd', on.values))).toEqual({ values: {}, records: {} })
    expect(turnPresetOff(on, 'dyslexia')).toEqual({ values: {}, records: {} })
  })

  it('counts a preset whose values were all replaced from elsewhere as off, and prunes its record', () => {
    const { state } = run([{ on: 'adhd' }])
    const overwritten: PresetState = {
      ...state,
      values: {
        ...START,
        fontFamily: 'Lexend',
        lineHeight: 2.2,
        justify: true,
        fontWeight: 500,
        fontStyle: 'italic',
        lineFocus: false,
        bionicReading: false,
        maxLineChars: 80,
      },
    }
    expect(activePresets(overwritten)).toEqual([])
    const pruned = prunePresets(overwritten)
    expect(pruned).toEqual({ values: {}, records: { adhd: null } })
  })

  it('does not count a value the preset set that was already there as a sign it is still on', () => {
    const { state } = run([{ on: 'adhd' }])
    const replaced: PresetState = { ...state, values: { ...START } }
    expect(START.fontWeight).toBe(state.values.fontWeight)
    expect(activePresets(replaced)).toEqual([])
  })

  it('keeps a preset that changed nothing on until it is turned off', () => {
    const values = presetValues('adhd', START)
    const alreadyThere: PresetState = { values: { ...START, ...values }, records: {} }
    const on = apply(alreadyThere, turnPresetOn(alreadyThere, 'adhd', values))
    expect(activePresets(on)).toEqual(['adhd'])
    expect(prunePresets(on)).toEqual({ values: {}, records: {} })
    expect(apply(on, turnPresetOff(on, 'adhd'))).toEqual(alreadyThere)
  })

  it('keeps a preset on while a later one covers every value it set', () => {
    const { state } = run([{ on: 'adhd' }, { on: 'dyslexia' }])
    expect(activePresets(state)).toEqual(['adhd', 'dyslexia'])
    expect(prunePresets(state)).toEqual({ values: {}, records: {} })
  })
})

describe('stored preset records', () => {
  const record = { order: 2, keys: { fontFamily: { before: null, set: 'OpenDyslexic, sans-serif' }, maxLineChars: { before: null, set: 65 } } }

  it('only records keys the server accepts in a record', () => {
    for (const id of ['dyslexia', 'adhd'] as const) {
      for (const key of Object.keys(presetValues(id, START))) expect(COMFORT_PRESET_SETTING_KEYS).toContain(key)
    }
  })

  it('keeps a record and a removed record in the account defaults', () => {
    expect(sanitizeEpubComfortSettings({ comfortPresetDyslexia: record, comfortPresetAdhd: null })).toEqual({
      comfortPresetDyslexia: record,
      comfortPresetAdhd: null,
    })
    expect(sanitizeDefaultSettings('epub', { comfortPresetAdhd: record })).toMatchObject({ comfortPresetAdhd: record, comfortPresetDyslexia: null })
  })

  it.each([
    ['a key no preset sets', { ...record, keys: { themeName: { before: 'default', set: 'sepia' } } }],
    ['a missing previous value', { ...record, keys: { lineHeight: { set: 1.8 } } }],
    ['an object as a value', { ...record, keys: { lineHeight: { before: {}, set: 1.8 } } }],
    ['an extra field', { ...record, note: 'x' }],
    ['an order below one', { ...record, order: 0 }],
    ['keys given as a list', { ...record, keys: [] }],
  ])('drops a stored record with %s', (_label, broken) => {
    expect(sanitizeEpubComfortSettings({ comfortPresetDyslexia: broken })).toEqual({})
  })

  it("never carries a record in a book's own settings", () => {
    expect(sanitizeBookDelta('epub', { fontSize: 20, comfortPresetDyslexia: record, comfortPresetAdhd: null })).toEqual({ fontSize: 20 })
  })
})
