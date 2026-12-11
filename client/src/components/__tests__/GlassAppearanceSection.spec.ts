import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GLASS_PRESETS, type GlassPreset } from '@/lib/glass-settings'
import GlassAppearanceSection from '../GlassAppearanceSection.vue'

const themeStore = reactive({
  glassPanelOpacity: 55,
  glassPanelBlur: 16,
  wallpaper: 'aurora',
  wallpaperBlur: 0,
  wallpaperDim: 35,
  reduceTransparency: false,
  wallpaperVersion: 0,
  wallpaperOwner: 0,
  setGlassSetting: vi.fn<(slider: string, value: number) => void>((slider: string, value: number) => {
    ;(themeStore as Record<string, unknown>)[slider] = value
  }),
  setWallpaper: vi.fn<(id: string) => void>(),
  setWallpaperVersion: vi.fn<(version: number) => void>(),
  setReduceTransparency: vi.fn<(reduce: boolean) => void>((reduce: boolean) => {
    themeStore.reduceTransparency = reduce
  }),
  applyGlassPreset: vi.fn<(preset: GlassPreset) => void>((preset: GlassPreset) => {
    Object.assign(themeStore, {
      wallpaper: preset.wallpaper,
      wallpaperDim: preset.wallpaperDim,
      wallpaperBlur: preset.wallpaperBlur,
      glassPanelOpacity: preset.glassPanelOpacity,
      glassPanelBlur: preset.glassPanelBlur,
    })
  }),
})

vi.mock('@/stores/theme', () => ({ useThemeStore: () => themeStore }))
vi.mock('@/features/auth/composables/useAuth', async () => {
  const { ref } = await import('vue')
  return { useAuth: () => ({ user: ref({ id: 3 }) }) }
})
vi.mock('@/lib/api', () => ({ api: vi.fn<() => Promise<Response>>(() => Promise.resolve(new Response(null, { status: 404 }))) }))

describe('GlassAppearanceSection', () => {
  beforeEach(() => {
    Object.assign(themeStore, { glassPanelOpacity: 55, glassPanelBlur: 16, wallpaper: 'aurora', wallpaperBlur: 0, wallpaperDim: 35, reduceTransparency: false })
    vi.clearAllMocks()
  })

  it.each(['popover', 'sheet', 'settings'] as const)('lays out presets, wallpaper, the four sliders and the switch in the %s', async (layout) => {
    const wrapper = mount(GlassAppearanceSection, { props: { layout } })
    await flushPromises()

    expect(wrapper.findAll('[data-glass-preset]').map((preset) => preset.text())).toEqual(['Frosted', 'Clear', 'Midnight', 'Paper'])
    expect(wrapper.findAll('[data-glass-slider]').map((slider) => slider.attributes('aria-valuetext'))).toEqual(['55%', '16 px', '0 px', '35%'])
    expect(wrapper.findAll('[data-wallpaper-tile]')).toHaveLength(12)
    expect(wrapper.get('[data-glass-reduce]').attributes('aria-checked')).toBe('false')
  })

  it('marks Frosted as the current preset at the defaults and applies another in one click', async () => {
    const wrapper = mount(GlassAppearanceSection, { props: { layout: 'popover' } })
    const presets = () => wrapper.findAll('[data-glass-preset]').map((preset) => preset.attributes('aria-pressed'))
    expect(presets()).toEqual(['true', 'false', 'false', 'false'])

    await wrapper.get('[data-glass-preset="paper"]').trigger('click')

    expect(themeStore.applyGlassPreset).toHaveBeenCalledWith(GLASS_PRESETS[3])
    expect(presets()).toEqual(['false', 'false', 'false', 'true'])
    expect(wrapper.text()).toContain('Meadow')
  })

  it('moves a slider and turns transparency down', async () => {
    const wrapper = mount(GlassAppearanceSection, { props: { layout: 'settings' } })

    await wrapper.get('[data-glass-slider="wallpaperDim"]').setValue('60')
    await wrapper.get('[data-glass-reduce]').trigger('click')

    expect(themeStore.setGlassSetting).toHaveBeenCalledWith('wallpaperDim', 60)
    expect(themeStore.setReduceTransparency).toHaveBeenCalledWith(true)
    expect(wrapper.get('[data-glass-slider="wallpaperDim"]').attributes('aria-valuetext')).toBe('60%')
  })
})
