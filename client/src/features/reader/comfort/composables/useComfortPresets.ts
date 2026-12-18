import { computed } from 'vue'
import { toast } from 'vue-sonner'
import {
  COMFORT_PRESET_RECORD_KEY,
  COMFORT_PRESET_SETTING_KEYS,
  type ComfortPresetId,
  type ComfortPresetRecord,
  type EpubReaderSettings,
} from '@bookorbit/types'
import { i18n } from '@/i18n'
import { installReaderComfortMessages, READER_COMFORT_ROOT } from '../i18n'
import { comfortPreset } from '../lib/presets'
import { activePresets, prunePresets, turnPresetOff, turnPresetOn, type PresetChange, type PresetState } from '../lib/preset-records'

/** The account defaults a preset changes: in the reader, or on the settings page. */
export interface PresetDefaults {
  current: () => EpubReaderSettings
  /** Reads the latest copy (another tab, another device) so what a preset replaces is current. */
  refresh: () => Promise<void>
  /** Saves values and records together, as one change. */
  write: (patch: Partial<EpubReaderSettings>) => void
}

const PRESET_IDS = Object.keys(COMFORT_PRESET_RECORD_KEY) as ComfortPresetId[]

function stateOf(settings: EpubReaderSettings): PresetState {
  const source = settings as unknown as Record<string, unknown>
  const values = Object.fromEntries(COMFORT_PRESET_SETTING_KEYS.map((key) => [key, source[key] ?? null])) as PresetState['values']
  const records: PresetState['records'] = {}
  for (const id of PRESET_IDS) {
    const record = settings[COMFORT_PRESET_RECORD_KEY[id]]
    if (record) records[id] = record
  }
  return { values, records }
}

function applyChange(state: PresetState, change: PresetChange): PresetState {
  const records = { ...state.records }
  for (const id of Object.keys(change.records) as ComfortPresetId[]) {
    const record = change.records[id]
    if (record) records[id] = record
    else delete records[id]
  }
  return { values: { ...state.values, ...change.values }, records }
}

function patchOf(changes: PresetChange[]): Partial<EpubReaderSettings> {
  const patch: Record<string, unknown> = {}
  for (const change of changes) {
    Object.assign(patch, change.values)
    for (const id of Object.keys(change.records) as ComfortPresetId[]) {
      patch[COMFORT_PRESET_RECORD_KEY[id]] = change.records[id] as ComfortPresetRecord | null
    }
  }
  return patch as Partial<EpubReaderSettings>
}

function presetName(id: ComfortPresetId): string {
  return i18n.global.t(`${READER_COMFORT_ROOT}.presets.${id}`)
}

/**
 * Dyslexia and ADHD presets as switches on the account defaults: on writes the preset's values and
 * what they replaced; off gives back what is still the preset's and leaves the reader's own edits.
 */
export function useComfortPresets(defaults: PresetDefaults) {
  installReaderComfortMessages()

  const active = computed(() => activePresets(stateOf(defaults.current())))

  async function toggle(id: ComfortPresetId) {
    await defaults.refresh()
    const settings = defaults.current()
    const pruned = prunePresets(stateOf(settings))
    const state = applyChange(stateOf(settings), pruned)
    const turningOn = !activePresets(state).includes(id)
    const preset = comfortPreset(id, settings)
    const change = turningOn ? turnPresetOn(state, id, { ...preset.look, ...preset.comfort } as PresetState['values']) : turnPresetOff(state, id)
    const patch = patchOf([pruned, change])
    if (Object.keys(patch).length > 0) defaults.write(patch)
    const key = turningOn ? 'presets.turnedOn' : 'presets.turnedOff'
    toast.success(i18n.global.t(`${READER_COMFORT_ROOT}.${key}`, { name: presetName(id) }))
  }

  return { active, toggle }
}
