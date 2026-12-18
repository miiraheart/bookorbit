import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { mount } from '@vue/test-utils'
import { EPUB_COMFORT_DEFAULTS, EPUB_READER_DEFAULTS, type ComfortPresetId, type EpubReaderSettings } from '@bookorbit/types'

const toasts = vi.hoisted(() => ({ success: vi.fn<(message: string) => void>() }))
vi.mock('vue-sonner', () => ({ toast: toasts }))
const authUser = vi.hoisted(() => ({ value: { id: 1, settings: { syncReaderPreferences: true } as Record<string, unknown> } }))
vi.mock('@/features/auth/composables/useAuth', () => ({ useAuth: () => ({ user: authUser }) }))

import { useComfortPresets, type PresetDefaults } from '../composables/useComfortPresets'
import { comfortPreset } from '../lib/presets'
import ComfortAidsSettings from '../components/ComfortAidsSettings.vue'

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

describe('preset switches in the reading aids', () => {
  function mountAids(activePresets: ComfortPresetId[], presetPinnedKeys: string[] = []) {
    return mount(ComfortAidsSettings, {
      props: { comfort: EPUB_COMFORT_DEFAULTS, look: EPUB_READER_DEFAULTS, activePresets, presetPinnedKeys },
      attachTo: document.body,
    })
  }

  function describedText(wrapper: ReturnType<typeof mountAids>, id: ComfortPresetId) {
    const ids = (wrapper.get(`[data-preset="${id}"]`).attributes('aria-describedby') ?? '').split(' ').filter(Boolean)
    return ids.map((describedBy) => document.getElementById(describedBy)?.textContent?.trim() ?? `missing ${describedBy}`)
  }

  beforeEach(() => {
    authUser.value = { id: 1, settings: { syncReaderPreferences: true } }
  })

  it('shows which preset is on, with a mark that is not only colour', () => {
    const wrapper = mountAids(['adhd'])
    expect(wrapper.get('[data-preset="adhd"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-preset="dyslexia"]').attributes('aria-pressed')).toBe('false')
    expect(wrapper.find('[data-preset="adhd"] [data-pressed-mark]').exists()).toBe(true)
    expect(wrapper.find('[data-preset="dyslexia"] [data-pressed-mark]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('names each switch by its label and describes it with its hint', () => {
    const wrapper = mountAids([])
    expect(wrapper.get('[data-preset="dyslexia"]').attributes('aria-label')).toBe('Dyslexia friendly')
    expect(describedText(wrapper, 'dyslexia')).toEqual(['OpenDyslexic, larger text, extra spacing, left aligned'])
    wrapper.unmount()
  })

  it('says the presets apply to every book, or to this device when settings do not sync', () => {
    const synced = mountAids([])
    expect(synced.text()).toContain('switch for all your books.')
    synced.unmount()
    authUser.value = { id: 1, settings: { syncReaderPreferences: false } }
    const local = mountAids([])
    expect(local.text()).toContain('all your books on this device')
    local.unmount()
  })

  it('names every setting this book keeps for itself, and links the note to both switches', () => {
    const wrapper = mountAids(['dyslexia'], ['fontFamily', 'fontSize', 'lineFocus'])
    const note = wrapper.get('[data-preset-pinned]')
    expect(note.text()).toContain('font, text size, and paragraph focus')
    for (const id of ['dyslexia', 'adhd'] as const) expect(describedText(wrapper, id)).toContain(note.text())
    wrapper.unmount()
  })

  it('shows no pin note when the book keeps nothing a preset sets', () => {
    const wrapper = mountAids([], [])
    expect(wrapper.find('[data-preset-pinned]').exists()).toBe(false)
    wrapper.unmount()
  })
})
