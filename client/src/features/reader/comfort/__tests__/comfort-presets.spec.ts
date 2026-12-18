import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { EPUB_READER_DEFAULTS, type EpubReaderSettings } from '@bookorbit/types'

const toasts = vi.hoisted(() => ({ success: vi.fn<(message: string) => void>() }))
vi.mock('vue-sonner', () => ({ toast: toasts }))

import { useComfortPresets, type PresetDefaults } from '../composables/useComfortPresets'
import { comfortPreset } from '../lib/presets'

function fakeDefaults(start: Partial<EpubReaderSettings> = {}) {
  const settings = ref<EpubReaderSettings>({ ...EPUB_READER_DEFAULTS, ...start })
  const writes: Partial<EpubReaderSettings>[] = []
  let elsewhere: Partial<EpubReaderSettings> | null = null
  const defaults: PresetDefaults = {
    current: () => settings.value,
    refresh: vi.fn<() => Promise<void>>(async () => {
      if (elsewhere) settings.value = { ...settings.value, ...elsewhere }
      elsewhere = null
    }),
    write: (patch) => {
      writes.push(patch)
      settings.value = { ...settings.value, ...patch }
    },
  }
  return {
    defaults,
    settings,
    writes,
    changeElsewhere: (patch: Partial<EpubReaderSettings>) => (elsewhere = patch),
  }
}

describe('useComfortPresets', () => {
  beforeEach(() => toasts.success.mockClear())

  it('turns a preset on with its values and its record in one save, and shows it as on', async () => {
    const store = fakeDefaults()
    const presets = useComfortPresets(store.defaults)
    await presets.toggle('dyslexia')
    expect(store.writes).toHaveLength(1)
    const preset = comfortPreset('dyslexia', EPUB_READER_DEFAULTS)
    expect(store.writes[0]).toMatchObject({ ...preset.look, ...preset.comfort })
    expect(store.writes[0]!.comfortPresetDyslexia).toMatchObject({ order: 1 })
    expect(presets.active.value).toEqual(['dyslexia'])
    expect(toasts.success).toHaveBeenCalledWith(expect.stringContaining('Dyslexia friendly'))
  })

  it('gives back the account values when turned off again', async () => {
    const store = fakeDefaults({ fontSize: 18, lineHeight: 1.4 })
    const presets = useComfortPresets(store.defaults)
    await presets.toggle('dyslexia')
    await presets.toggle('dyslexia')
    expect(store.settings.value).toEqual({ ...EPUB_READER_DEFAULTS, fontSize: 18, lineHeight: 1.4 })
    expect(presets.active.value).toEqual([])
  })

  it('reads the latest account values before working out what to give back', async () => {
    const store = fakeDefaults({ fontSize: 18 })
    const presets = useComfortPresets(store.defaults)
    store.changeElsewhere({ fontSize: 22, lineHeight: 1.3 })
    await presets.toggle('dyslexia')
    expect(store.defaults.refresh).toHaveBeenCalledTimes(1)
    expect(store.settings.value.fontSize).toBe(22)
    await presets.toggle('dyslexia')
    expect(store.settings.value).toMatchObject({ fontSize: 22, lineHeight: 1.3 })
  })

  it('takes the size from the account, not from the book being read', async () => {
    const store = fakeDefaults({ fontSize: 24 })
    const presets = useComfortPresets(store.defaults)
    await presets.toggle('dyslexia')
    expect(store.settings.value.fontSize).toBe(24)
  })

  it('drops the record of a preset whose values were replaced, in the same save as the next toggle', async () => {
    const store = fakeDefaults()
    const presets = useComfortPresets(store.defaults)
    await presets.toggle('adhd')
    store.settings.value = { ...EPUB_READER_DEFAULTS, comfortPresetAdhd: store.settings.value.comfortPresetAdhd }
    expect(presets.active.value).toEqual([])
    await presets.toggle('dyslexia')
    expect(store.writes.at(-1)).toMatchObject({ comfortPresetAdhd: null, comfortPresetDyslexia: { order: 1 } })
  })
})
