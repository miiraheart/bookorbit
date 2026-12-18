import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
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

describe('putting presets back after a reset', () => {
  it('turns the given presets on again in order, in one save and without a message', async () => {
    const store = fakeDefaults({ fontSize: 18 })
    const presets = useComfortPresets(store.defaults)
    await presets.toggle('dyslexia')
    await presets.toggle('adhd')
    const order = [...presets.active.value]
    store.settings.value = { ...EPUB_READER_DEFAULTS }
    toasts.success.mockClear()
    const writes = store.writes.length
    await presets.restorePresets(order)
    expect(store.writes).toHaveLength(writes + 1)
    expect(presets.active.value).toEqual(['dyslexia', 'adhd'])
    expect(store.settings.value.fontFamily).toBe(comfortPreset('adhd', EPUB_READER_DEFAULTS).look.fontFamily)
    expect(toasts.success).not.toHaveBeenCalled()
    await presets.toggle('adhd')
    await presets.toggle('dyslexia')
    expect(store.settings.value).toMatchObject({ fontSize: EPUB_READER_DEFAULTS.fontSize, fontFamily: EPUB_READER_DEFAULTS.fontFamily })
  })
})

describe('turning off every reading aid at once', () => {
  beforeEach(() => toasts.success.mockClear())

  it('turns off both presets and every aid in one save, giving back what the presets replaced', async () => {
    const store = fakeDefaults({ fontSize: 18, readingRuler: true, letterSpacing: 0.1, wordSpacing: 0.3 })
    const presets = useComfortPresets(store.defaults)
    await presets.toggle('dyslexia')
    await presets.toggle('adhd')
    const writesBefore = store.writes.length
    await presets.turnOffAids()
    expect(store.writes).toHaveLength(writesBefore + 1)
    expect(store.settings.value).toMatchObject({
      fontSize: 18,
      fontFamily: EPUB_READER_DEFAULTS.fontFamily,
      lineHeight: EPUB_READER_DEFAULTS.lineHeight,
      lineFocus: false,
      bionicReading: false,
      readingRuler: false,
      plainAlignment: false,
      maxLineChars: null,
      letterSpacing: null,
      wordSpacing: null,
      comfortPresetDyslexia: null,
      comfortPresetAdhd: null,
    })
    expect(presets.active.value).toEqual([])
  })

  it('undoes it, giving back the presets and the aids', async () => {
    const store = fakeDefaults({ readingRuler: true })
    const presets = useComfortPresets(store.defaults)
    await presets.toggle('adhd')
    const before = { ...store.settings.value }
    const undo = await presets.turnOffAids()
    undo()
    expect(store.settings.value).toEqual(before)
    expect(presets.active.value).toEqual(['adhd'])
  })

  it('keeps what was changed after turning off when undoing', async () => {
    const store = fakeDefaults({ readingRuler: true })
    const presets = useComfortPresets(store.defaults)
    await presets.toggle('adhd')
    const undo = await presets.turnOffAids()
    store.defaults.write({ readingRuler: true, fontFamily: 'Georgia, serif' })
    undo()
    expect(store.settings.value).toMatchObject({ readingRuler: true, fontFamily: 'Georgia, serif', lineFocus: true, bionicReading: true })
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

  it('turns off every aid with one button and offers to undo it until the panel closes', async () => {
    const undo = vi.fn<() => void>()
    const turnOffAids = vi.fn<() => Promise<() => void>>(async () => undo)
    const wrapper = mount(ComfortAidsSettings, {
      props: { comfort: { ...EPUB_COMFORT_DEFAULTS, readingRuler: true }, look: EPUB_READER_DEFAULTS, activePresets: [], turnOffAids },
    })
    await wrapper.get('[data-aids-off]').trigger('click')
    await flushPromises()
    expect(turnOffAids).toHaveBeenCalledTimes(1)
    const status = wrapper.get('[role="status"]')
    expect(status.text()).toContain('Reading aids turned off')
    await status.get('button').trigger('click')
    expect(undo).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[role="status"] button').exists()).toBe(false)
    wrapper.unmount()
  })

  it('offers the button only while a preset, an aid or extra spacing is on', () => {
    const turnOffAids = vi.fn<() => Promise<() => void>>()
    const off = mount(ComfortAidsSettings, { props: { comfort: EPUB_COMFORT_DEFAULTS, look: EPUB_READER_DEFAULTS, activePresets: [], turnOffAids } })
    expect(off.find('[data-aids-off]').exists()).toBe(false)
    const spaced = mount(ComfortAidsSettings, {
      props: {
        comfort: EPUB_COMFORT_DEFAULTS,
        look: { ...EPUB_READER_DEFAULTS, letterSpacing: 0.05, wordSpacing: 0.15 },
        activePresets: [],
        turnOffAids,
      },
    })
    expect(spaced.find('[data-aids-off]').exists()).toBe(true)
    const preset = mount(ComfortAidsSettings, {
      props: { comfort: EPUB_COMFORT_DEFAULTS, look: EPUB_READER_DEFAULTS, activePresets: ['adhd'], turnOffAids },
    })
    expect(preset.find('[data-aids-off]').exists()).toBe(true)
  })

  it('says when the page width keeps lines shorter than the limit, and only while a limit is on', () => {
    const limited = mount(ComfortAidsSettings, {
      props: { comfort: { ...EPUB_COMFORT_DEFAULTS, maxLineChars: 70 }, look: EPUB_READER_DEFAULTS, lineLimitedByPage: true },
    })
    expect(limited.get('[data-line-limited]').text()).toBe('Limited by the page width. Widen the page to fit more.')
    const noLimit = mount(ComfortAidsSettings, { props: { comfort: EPUB_COMFORT_DEFAULTS, look: EPUB_READER_DEFAULTS, lineLimitedByPage: true } })
    expect(noLimit.find('[data-line-limited]').exists()).toBe(false)
  })

  it('offers to drop what an old preset saved on this book', async () => {
    const wrapper = mount(ComfortAidsSettings, {
      props: { comfort: EPUB_COMFORT_DEFAULTS, look: EPUB_READER_DEFAULTS, oldPresetImprint: 'dyslexia' },
    })
    const offer = wrapper.get('[data-old-preset]')
    expect(offer.text()).toContain('Dyslexia friendly')
    await offer.get('button').trigger('click')
    expect(wrapper.emitted('dropOldPreset')).toHaveLength(1)
    const none = mount(ComfortAidsSettings, { props: { comfort: EPUB_COMFORT_DEFAULTS, look: EPUB_READER_DEFAULTS, oldPresetImprint: null } })
    expect(none.find('[data-old-preset]').exists()).toBe(false)
  })

  it('shows no pin note when the book keeps nothing a preset sets', () => {
    const wrapper = mountAids([], [])
    expect(wrapper.find('[data-preset-pinned]').exists()).toBe(false)
    wrapper.unmount()
  })
})
