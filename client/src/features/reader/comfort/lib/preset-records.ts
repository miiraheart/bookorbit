import {
  COMFORT_PRESET_RECORD_KEY,
  COMFORT_PRESET_SETTING_KEYS,
  type ComfortPresetId,
  type ComfortPresetRecord,
  type ComfortPresetValue,
  type EpubReaderSettings,
} from '@bookorbit/types'

export type PresetValues = Record<string, ComfortPresetValue>
export type PresetRecords = Partial<Record<ComfortPresetId, ComfortPresetRecord>>

export interface PresetState {
  values: PresetValues
  records: PresetRecords
}

/** Only what changed: values to write, and records to write or (null) to remove. */
export interface PresetChange {
  values: PresetValues
  records: Partial<Record<ComfortPresetId, ComfortPresetRecord | null>>
}

const PRESET_IDS = Object.keys(COMFORT_PRESET_RECORD_KEY) as ComfortPresetId[]

class Draft {
  readonly values: PresetValues
  readonly records: PresetRecords
  private readonly change: PresetChange = { values: {}, records: {} }

  constructor(state: PresetState) {
    this.values = { ...state.values }
    this.records = { ...state.records }
  }

  setValue(key: string, value: ComfortPresetValue) {
    this.values[key] = value
    this.change.values[key] = value
  }

  setRecord(id: ComfortPresetId, record: ComfortPresetRecord | null) {
    if (record) this.records[id] = record
    else delete this.records[id]
    this.change.records[id] = record
  }

  result(): PresetChange {
    return this.change
  }
}

function rank(records: PresetRecords, id: ComfortPresetId): [number, number] {
  return [records[id]!.order, PRESET_IDS.indexOf(id)]
}

function isLater(records: PresetRecords, id: ComfortPresetId, than: ComfortPresetId): boolean {
  const [order, index] = rank(records, id)
  const [otherOrder, otherIndex] = rank(records, than)
  return order > otherOrder || (order === otherOrder && index > otherIndex)
}

/** In turn-on order; equal stamps (two devices turning presets on while apart) fall back to a fixed order. */
function presetsInOrder(records: PresetRecords): ComfortPresetId[] {
  return PRESET_IDS.filter((id) => records[id]).sort((a, b) => (isLater(records, a, b) ? 1 : isLater(records, b, a) ? -1 : 0))
}

/** The next preset turned on after `id` that also set `key`. */
function nextHolder(records: PresetRecords, id: ComfortPresetId, key: string): ComfortPresetId | undefined {
  return presetsInOrder(records).find((other) => other !== id && isLater(records, other, id) && key in records[other]!.keys)
}

/**
 * A key is still the preset's when the defaults hold its value, or when the next preset on that key
 * took over from exactly its value (no edit came in between). Only keys the preset changed count: a
 * value it set that was already there says nothing. A preset that changed nothing stays on until
 * turned off.
 */
function holdsAny(state: PresetState, id: ComfortPresetId): boolean {
  const changed = Object.entries(state.records[id]!.keys).filter(([, { before, set }]) => before !== set)
  if (changed.length === 0) return true
  return changed.some(([key, { set }]) => {
    if (state.values[key] === set) return true
    const next = nextHolder(state.records, id, key)
    return next !== undefined && state.records[next]!.keys[key]!.before === set
  })
}

function removePreset(draft: Draft, id: ComfortPresetId) {
  const record = draft.records[id]
  if (!record) return
  for (const [key, { before, set }] of Object.entries(record.keys)) {
    const next = nextHolder(draft.records, id, key)
    if (next !== undefined) {
      const nextRecord = draft.records[next]!
      if (nextRecord.keys[key]!.before === set)
        draft.setRecord(next, { ...nextRecord, keys: { ...nextRecord.keys, [key]: { ...nextRecord.keys[key]!, before } } })
    } else if (draft.values[key] === set) {
      draft.setValue(key, before)
    }
  }
  draft.setRecord(id, null)
}

export function activePresets(state: PresetState): ComfortPresetId[] {
  return presetsInOrder(state.records).filter((id) => holdsAny(state, id))
}

/** Drops records whose values were all replaced since (an edit, or a full save from an older app). */
export function prunePresets(state: PresetState): PresetChange {
  const draft = new Draft(state)
  for (const id of presetsInOrder(state.records)) {
    if (draft.records[id] && !holdsAny(draft, id)) removePreset(draft, id)
  }
  return draft.result()
}

export function turnPresetOn(state: PresetState, id: ComfortPresetId, presetValues: PresetValues): PresetChange {
  if (state.records[id] && holdsAny(state, id)) return { values: {}, records: {} }
  const draft = new Draft(state)
  removePreset(draft, id)
  const order = Math.max(0, ...Object.values(draft.records).map((record) => record.order)) + 1
  const keys: ComfortPresetRecord['keys'] = {}
  for (const [key, set] of Object.entries(presetValues)) {
    keys[key] = { before: draft.values[key] ?? null, set }
    draft.setValue(key, set)
  }
  draft.setRecord(id, { order, keys })
  return draft.result()
}

/**
 * Gives back what the preset replaced, key by key: through the next preset on that key when one
 * took over from it, else into the defaults unless the reader changed the value since.
 */
export function turnPresetOff(state: PresetState, id: ComfortPresetId): PresetChange {
  if (!state.records[id]) return { values: {}, records: {} }
  const draft = new Draft(state)
  removePreset(draft, id)
  return draft.result()
}

/** The preset values and records held in account defaults. */
export function presetStateOf(settings: EpubReaderSettings): PresetState {
  const source = settings as unknown as Record<string, unknown>
  const values = Object.fromEntries(COMFORT_PRESET_SETTING_KEYS.map((key) => [key, source[key] ?? null])) as PresetValues
  const records: PresetRecords = {}
  for (const id of PRESET_IDS) {
    const record = settings[COMFORT_PRESET_RECORD_KEY[id]]
    if (record) records[id] = record
  }
  return { values, records }
}

/** Every setting the presets that are on have set, in the account defaults. */
export function presetHeldKeys(settings: EpubReaderSettings): string[] {
  const state = presetStateOf(settings)
  return [...new Set(activePresets(state).flatMap((id) => Object.keys(state.records[id]!.keys)))]
}
