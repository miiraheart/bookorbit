import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GLASS_PRESETS } from '@/lib/glass-settings'
import { useThemeStore } from '../theme'

const root = document.documentElement

function freshStore() {
  setActivePinia(createPinia())
  return useThemeStore()
}

function painted() {
  return {
    wallpaper: root.getAttribute('data-wallpaper'),
    solid: root.hasAttribute('data-glass-solid'),
    panelOpacity: root.style.getPropertyValue('--glass-user-panel-opacity'),
    panelBlur: root.style.getPropertyValue('--glass-user-panel-blur'),
    wallpaperBlur: root.style.getPropertyValue('--wallpaper-blur'),
    wallpaperDim: root.style.getPropertyValue('--wallpaper-dim'),
    customImage: root.style.getPropertyValue('--wallpaper-custom-image'),
  }
}

describe('theme store, glass settings', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.stubGlobal('matchMedia', vi.fn<(query: string) => Pick<MediaQueryList, 'matches' | 'addEventListener' | 'removeEventListener'>>(() => ({
      matches: false,
      addEventListener: vi.fn<MediaQueryList['addEventListener']>(),
      removeEventListener: vi.fn<MediaQueryList['removeEventListener']>(),
    })))
    window.history.replaceState(null, '', '/')
    root.removeAttribute('data-wallpaper')
    root.removeAttribute('data-glass-solid')
    root.removeAttribute('style')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('starts from the defaults and paints them on the root for the glass CSS', () => {
    const store = freshStore()

    expect({
      glassPanelOpacity: store.glassPanelOpacity,
      glassPanelBlur: store.glassPanelBlur,
      wallpaper: store.wallpaper,
      wallpaperBlur: store.wallpaperBlur,
      wallpaperDim: store.wallpaperDim,
      reduceTransparency: store.reduceTransparency,
      wallpaperVersion: store.wallpaperVersion,
    }).toEqual({
      glassPanelOpacity: 55,
      glassPanelBlur: 16,
      wallpaper: 'aurora',
      wallpaperBlur: 0,
      wallpaperDim: 35,
      reduceTransparency: false,
      wallpaperVersion: 0,
    })
    expect(painted()).toEqual({
      wallpaper: 'aurora',
      solid: false,
      panelOpacity: '55%',
      panelBlur: '16px',
      wallpaperBlur: '0px',
      wallpaperDim: '35%',
      customImage: '',
    })
  })

  it.each([
    ['glassPanelOpacity', 5, 20],
    ['glassPanelOpacity', 140, 100],
    ['glassPanelBlur', -3, 0],
    ['glassPanelBlur', 40, 32],
    ['wallpaperBlur', 99, 40],
    ['wallpaperDim', 95, 90],
    ['wallpaperDim', 12.6, 13],
  ] as const)('clamps %s %s to %s', async (slider, input, expected) => {
    const store = freshStore()

    store.setGlassSetting(slider, input)
    await nextTick()

    expect(store[slider]).toBe(expected)
    expect(localStorage.getItem(slider)).toBe(String(expected))
  })

  it('restores stored values and drops unusable ones', () => {
    localStorage.setItem('glassPanelOpacity', '30')
    localStorage.setItem('glassPanelBlur', '"lots"')
    localStorage.setItem('wallpaper', '"meadow"')
    localStorage.setItem('wallpaperDim', '500')
    localStorage.setItem('reduceTransparency', 'true')

    const store = freshStore()

    expect([store.glassPanelOpacity, store.glassPanelBlur, store.wallpaper, store.wallpaperDim, store.reduceTransparency]).toEqual([
      30,
      16,
      'meadow',
      90,
      true,
    ])
    expect(painted().solid).toBe(true)
  })

  it('falls back to the default wallpaper when the stored one no longer exists', () => {
    localStorage.setItem('wallpaper', '"beach"')
    expect(freshStore().wallpaper).toBe('aurora')
  })

  it('applies a preset as one change of all five values', () => {
    const store = freshStore()
    const midnight = GLASS_PRESETS.find((preset) => preset.id === 'midnight')!

    store.applyGlassPreset(midnight)

    expect(painted()).toMatchObject({ wallpaper: 'nebula', panelOpacity: '70%', panelBlur: '24px', wallpaperBlur: '12px', wallpaperDim: '55%' })
    expect(store.reduceTransparency).toBe(false)
  })

  it('paints the uploaded picture only while it is chosen and has a version', async () => {
    const store = freshStore()

    store.setWallpaper('custom')
    expect(painted().customImage).toBe('')

    store.setWallpaperVersion(1765400000123, 3)
    expect(painted().customImage).toBe('url("/api/v1/users/3/wallpaper?v=1765400000123")')
    await nextTick()
    expect(localStorage.getItem('wallpaperVersion')).toBe('1765400000123')

    store.setWallpaper('dusk')
    expect(painted()).toMatchObject({ wallpaper: 'dusk', customImage: '' })
  })

  it('starts an uploaded picture under a 50% dim and gives the gradients their 35% back, unless the user moved it', () => {
    const store = freshStore()

    store.setWallpaper('custom')
    expect(store.wallpaperDim).toBe(50)
    store.setWallpaper('dusk')
    expect(store.wallpaperDim).toBe(35)

    store.setGlassSetting('wallpaperDim', 20)
    store.setWallpaper('custom')
    expect(store.wallpaperDim).toBe(20)
  })

  it('treats a painted picture like an upload: it starts under the 50% dim and syncs as a wallpaper id', async () => {
    const store = freshStore()

    store.setWallpaper('citrus')
    await nextTick()

    expect([store.wallpaper, store.wallpaperDim]).toEqual(['citrus', 50])
    expect(painted()).toMatchObject({ wallpaper: 'citrus', customImage: '' })
    expect(localStorage.getItem('wallpaper')).toBe('"citrus"')
    store.setWallpaper('lagoon')
    expect(store.wallpaperDim).toBe(35)
  })

  it('forgets the uploaded picture on sign-out, so the next account never paints it', async () => {
    const store = freshStore()
    store.setWallpaperVersion(42, 3)
    store.setWallpaper('custom')

    store.forgetCustomWallpaper()
    await nextTick()

    expect([store.wallpaper, store.wallpaperVersion, store.wallpaperOwner, store.wallpaperDim]).toEqual(['aurora', 0, 0, 35])
    expect(painted().customImage).toBe('')
    expect([localStorage.getItem('wallpaper'), localStorage.getItem('wallpaperVersion'), localStorage.getItem('wallpaperOwner')]).toEqual([
      '"aurora"',
      '0',
      '0',
    ])
  })

  it('keeps the shared settings of the other styles out of glass and leaves their values alone', () => {
    localStorage.setItem('surfaceOpacity', '84')
    localStorage.setItem('style', '"glass"')
    const store = freshStore()

    expect(store.appearanceControls).toEqual({
      surfacePalette: false,
      glowTexture: false,
      glass: true,
      background: true,
      surfaceOpacity: false,
      brightness: true,
    })
    expect(store.surfaceOpacity).toBe(84)
    expect(root.getAttribute('data-style')).toBe('glass')
  })
})
