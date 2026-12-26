import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInThisContext } from 'node:vm'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { DEFAULT_GLOW_TEXTURE, DEFAULT_STYLE, DEFAULT_SURFACE_PALETTE, DEFAULT_WALLPAPER, GLOW_REACH_DEFAULT, WALLPAPER_IDS } from '@bookorbit/types'
import { GLASS_RANGES, GLASS_SLIDERS } from '@/lib/glass-settings'
import { DEFAULT_ACCENT } from '@/lib/theme-accent-meta'
import { STANDALONE_ROUTE_PREFIXES, THEME_STYLES, isAppShellPath } from '@/lib/theme-styles'
import { routes } from '@/router'
import { DEFAULT_RADIUS, useThemeStore } from '../theme'

const themeInitSource = readFileSync(resolve(process.cwd(), 'public/theme-init.js'), 'utf8')

function runThemeInit(systemDark: boolean, path = '/') {
  window.history.replaceState(null, '', path)
  vi.stubGlobal(
    'matchMedia',
    vi.fn<(query: string) => Pick<MediaQueryList, 'matches' | 'media' | 'addEventListener' | 'removeEventListener'>>((query: string) => ({
      matches: systemDark,
      media: query,
      addEventListener: vi.fn<MediaQueryList['addEventListener']>(),
      removeEventListener: vi.fn<MediaQueryList['removeEventListener']>(),
    })),
  )
  runInThisContext(themeInitSource)
}

describe('theme-init', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.className = ''
    document.documentElement.removeAttribute('data-style')
    document.documentElement.removeAttribute('data-surface')
    document.documentElement.removeAttribute('data-glow-texture')
    document.documentElement.removeAttribute('data-glow-spill')
    document.documentElement.removeAttribute('data-wallpaper')
    document.documentElement.removeAttribute('data-glass-solid')
    document.documentElement.removeAttribute('style')
  })

  it.each([
    { systemDark: false, expectedDark: false },
    { systemDark: true, expectedDark: true },
  ])('defaults to the system color scheme when systemDark=$systemDark', ({ systemDark, expectedDark }) => {
    runThemeInit(systemDark)

    expect(document.documentElement.classList.contains('dark')).toBe(expectedDark)
    expect(window.matchMedia).toHaveBeenCalledWith('(prefers-color-scheme: dark)')
  })

  it('resolves a saved system preference before the app mounts', () => {
    localStorage.setItem('theme', JSON.stringify('system'))

    runThemeInit(true)

    expect(document.documentElement.classList.contains('dark')).toBe(true)
  })

  it.each([
    { theme: 'light', systemDark: true, expectedDark: false },
    { theme: 'dark', systemDark: false, expectedDark: true },
  ])('lets an explicit $theme preference override the system', ({ theme, systemDark, expectedDark }) => {
    localStorage.setItem('theme', JSON.stringify(theme))

    runThemeInit(systemDark)

    expect(document.documentElement.classList.contains('dark')).toBe(expectedDark)
  })

  it('supports legacy unquoted preferences and parses other stored appearance values', () => {
    localStorage.setItem('theme', 'dark')
    localStorage.setItem('accent', JSON.stringify('blue'))
    localStorage.setItem('radius', JSON.stringify('rounded'))

    runThemeInit(false)

    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.classList.contains('accent-blue')).toBe(true)
    expect(document.documentElement.classList.contains('radius-rounded')).toBe(true)
  })

  it('paints the reader’s own accent before the app loads exactly as the store does', async () => {
    setActivePinia(createPinia())
    const store = useThemeStore()
    store.setCustomAccent({ h: 300, c: 0.15, l: 0.5 })
    const names = ['--custom-h', '--custom-light-primary', '--custom-light-ink', '--custom-dark-primary', '--custom-dark-ink']
    const fromStore = names.map((name) => document.documentElement.style.getPropertyValue(name))
    expect(fromStore.every(Boolean)).toBe(true)
    expect(document.documentElement.classList.contains('accent-custom')).toBe(true)
    await nextTick()

    document.documentElement.className = ''
    document.documentElement.removeAttribute('style')
    runThemeInit(false)
    expect(document.documentElement.classList.contains('accent-custom')).toBe(true)
    expect(names.map((name) => document.documentElement.style.getPropertyValue(name))).toEqual(fromStore)
  })

  it('keeps surfaces neutral for a grey-ish own accent, before and after the app loads', async () => {
    setActivePinia(createPinia())
    useThemeStore().setCustomAccent({ h: 40, c: 0.01, l: 0.5 })
    expect(document.documentElement.classList.contains('accent-custom-neutral')).toBe(true)
    await nextTick()
    document.documentElement.className = ''
    runThemeInit(false)
    expect(document.documentElement.classList.contains('accent-custom-neutral')).toBe(true)
  })

  it('falls back to the default accent when the own accent was never worked out on this device', () => {
    localStorage.setItem('accent', JSON.stringify('custom'))
    runThemeInit(false)
    expect(document.documentElement.classList.contains(`accent-${DEFAULT_ACCENT}`)).toBe(true)
    expect(document.documentElement.classList.contains('accent-custom')).toBe(false)
  })

  it('tells charts and the browser bar to refresh when only the own colour changes', () => {
    setActivePinia(createPinia())
    const store = useThemeStore()
    store.setCustomAccent({ h: 300, c: 0.15, l: 0.5 })
    const before = store.appearanceKey
    store.setCustomAccent({ h: 120, c: 0.15, l: 0.5 })
    expect(store.appearanceKey).not.toBe(before)
    store.setAccent('teal')
    expect(document.documentElement.classList.contains('accent-custom')).toBe(false)
    expect(document.documentElement.classList.contains('accent-teal')).toBe(true)
  })

  it('paints the same defaults the theme store starts from', () => {
    runThemeInit(false)
    const painted = {
      accent: document.documentElement.className,
      style: document.documentElement.getAttribute('data-style'),
      surface: document.documentElement.getAttribute('data-surface'),
      glowTexture: document.documentElement.getAttribute('data-glow-texture'),
    }

    document.documentElement.className = ''
    setActivePinia(createPinia())
    const store = useThemeStore()

    expect(store.accent).toBe(DEFAULT_ACCENT)
    expect(painted.accent).toContain(`accent-${DEFAULT_ACCENT}`)
    expect(store.radius).toBe(DEFAULT_RADIUS)
    expect(painted.accent).not.toContain('radius-')
    expect(painted.style).toBe(DEFAULT_STYLE)
    expect(painted.surface).toBe(DEFAULT_SURFACE_PALETTE)
    expect(store.glowTexture).toBe(DEFAULT_GLOW_TEXTURE)
    expect(painted.glowTexture).toBe(DEFAULT_GLOW_TEXTURE)
  })

  it('paints a saved style and surface palette inside the app shell', () => {
    localStorage.setItem('style', JSON.stringify('nostalgia'))
    localStorage.setItem('surfacePalette', JSON.stringify('sepia'))

    runThemeInit(true, '/library/3')

    expect(document.documentElement.getAttribute('data-style')).toBe('nostalgia')
    expect(document.documentElement.getAttribute('data-surface')).toBe('sepia')
  })

  it.each(['/login', '/read/4/9', '/reset-password'])('keeps %s on the BookOrbit style', (path) => {
    localStorage.setItem('style', JSON.stringify('nostalgia'))

    runThemeInit(true, path)

    expect(document.documentElement.getAttribute('data-style')).toBe('bookorbit')
  })

  it('paints the stored glow reach, off at zero', () => {
    runThemeInit(false)
    expect(document.documentElement.getAttribute('data-glow')).toBe('on')
    expect(document.documentElement.style.getPropertyValue('--glow-reach')).toBe(String(GLOW_REACH_DEFAULT / 100))

    localStorage.setItem('glowReach', JSON.stringify(60))
    runThemeInit(false)
    expect(document.documentElement.style.getPropertyValue('--glow-reach')).toBe('0.6')

    localStorage.setItem('glowReach', JSON.stringify(0))
    runThemeInit(false)
    expect(document.documentElement.getAttribute('data-glow')).toBe('off')
  })

  it('lets the glow spill onto the cards past full reach, only in a style that spills', () => {
    localStorage.setItem('style', JSON.stringify('nostalgia'))
    localStorage.setItem('glowReach', JSON.stringify(100))
    runThemeInit(false)
    expect(document.documentElement.hasAttribute('data-glow-spill')).toBe(false)

    localStorage.setItem('glowReach', JSON.stringify(150))
    runThemeInit(false)
    expect(document.documentElement.hasAttribute('data-glow-spill')).toBe(true)

    document.documentElement.removeAttribute('data-glow-spill')
    runThemeInit(false, '/login')
    expect(document.documentElement.hasAttribute('data-glow-spill')).toBe(false)

    localStorage.setItem('style', JSON.stringify('bookorbit'))
    runThemeInit(false)
    expect(document.documentElement.hasAttribute('data-glow-spill')).toBe(false)
  })

  it('paints the stored glow texture, the default when none is stored', () => {
    runThemeInit(false)
    expect(document.documentElement.getAttribute('data-glow-texture')).toBe(DEFAULT_GLOW_TEXTURE)

    localStorage.setItem('glowTexture', JSON.stringify('galaxy'))
    runThemeInit(false)
    expect(document.documentElement.getAttribute('data-glow-texture')).toBe('galaxy')
  })

  it('paints the glass defaults the theme store starts from', () => {
    runThemeInit(false)
    const root = document.documentElement
    const initPainted = {
      wallpaper: root.getAttribute('data-wallpaper'),
      panelOpacity: root.style.getPropertyValue('--glass-user-panel-opacity'),
      panelBlur: root.style.getPropertyValue('--glass-user-panel-blur'),
      wallpaperBlur: root.style.getPropertyValue('--wallpaper-blur'),
      wallpaperDim: root.style.getPropertyValue('--wallpaper-dim'),
    }

    root.removeAttribute('style')
    setActivePinia(createPinia())
    useThemeStore()

    expect(initPainted).toEqual({
      wallpaper: DEFAULT_WALLPAPER,
      panelOpacity: root.style.getPropertyValue('--glass-user-panel-opacity'),
      panelBlur: root.style.getPropertyValue('--glass-user-panel-blur'),
      wallpaperBlur: root.style.getPropertyValue('--wallpaper-blur'),
      wallpaperDim: root.style.getPropertyValue('--wallpaper-dim'),
    })
    expect(root.hasAttribute('data-glass-solid')).toBe(false)
  })

  it('paints stored glass values clamped, the solid switch, and an unknown wallpaper as the default', () => {
    localStorage.setItem('glassPanelOpacity', '5')
    localStorage.setItem('wallpaperBlur', '18')
    localStorage.setItem('wallpaperDim', '"dark"')
    localStorage.setItem('wallpaper', JSON.stringify('beach'))
    localStorage.setItem('reduceTransparency', 'true')

    runThemeInit(true, '/library/3')

    const root = document.documentElement
    expect(root.style.getPropertyValue('--glass-user-panel-opacity')).toBe('20%')
    expect(root.style.getPropertyValue('--wallpaper-blur')).toBe('18px')
    expect(root.style.getPropertyValue('--wallpaper-dim')).toBe('35%')
    expect(root.getAttribute('data-wallpaper')).toBe(DEFAULT_WALLPAPER)
    expect(root.hasAttribute('data-glass-solid')).toBe(true)
  })

  it('points the first paint at the uploaded wallpaper only when one is chosen, versioned and owned', () => {
    localStorage.setItem('wallpaper', JSON.stringify('custom'))
    runThemeInit(false)
    expect(document.documentElement.style.getPropertyValue('--wallpaper-custom-image')).toBe('')

    localStorage.setItem('wallpaperVersion', '1765400000123')
    runThemeInit(false)
    expect(document.documentElement.style.getPropertyValue('--wallpaper-custom-image')).toBe('')

    localStorage.setItem('wallpaperOwner', '3')
    runThemeInit(false)
    expect(document.documentElement.getAttribute('data-wallpaper')).toBe('custom')
    expect(document.documentElement.style.getPropertyValue('--wallpaper-custom-image')).toBe('url("/api/v1/users/3/wallpaper?v=1765400000123")')
  })

  it('ignores stored values that are not strings', () => {
    localStorage.setItem('accent', JSON.stringify(42))

    runThemeInit(false)

    expect(document.documentElement.classList.contains(`accent-${DEFAULT_ACCENT}`)).toBe(true)
  })
})

describe('style scope paths', () => {
  it('mirrors the styles whose glow spills onto the cards', () => {
    const literal = /GLOW_SPILL_STYLES = (\[[^\]]*\])/.exec(themeInitSource)?.[1]
    expect(JSON.parse(literal!.replace(/'/g, '"'))).toEqual(THEME_STYLES.filter((style) => style.glowSpill).map((style) => style.id))
  })

  it('mirrors the wallpapers and the glass slider ranges', () => {
    const ids = /WALLPAPER_IDS = (\[[^\]]*\])/.exec(themeInitSource)?.[1]
    expect(JSON.parse(ids!.replace(/'/g, '"'))).toEqual([...WALLPAPER_IDS])

    const ranges = /GLASS_RANGES = (\{[^\n]*\})\n/.exec(themeInitSource)?.[1]
    const parsed = JSON.parse(ranges!.replace(/(\w+):/g, '"$1":')) as Record<string, number[]>
    expect(parsed).toEqual(
      Object.fromEntries(
        GLASS_SLIDERS.map((slider) => [slider, [GLASS_RANGES[slider].min, GLASS_RANGES[slider].max, GLASS_RANGES[slider].fallback]]),
      ),
    )
  })

  it('mirrors the standalone prefixes of the app', () => {
    const literal = /STANDALONE_ROUTE_PREFIXES = (\[[^\]]*\])/.exec(themeInitSource)?.[1]
    expect(JSON.parse(literal!.replace(/'/g, '"'))).toEqual([...STANDALONE_ROUTE_PREFIXES])
  })

  it('treats exactly the top-level routes outside the app shell as standalone', () => {
    const misclassified = routes
      .filter((record) => !record.redirect)
      .filter((record) => isAppShellPath(record.path.replace(/:[^/]+/g, '1')) !== (record.path === '/'))
      .map((record) => record.path)
    expect(misclassified).toEqual([])
  })
})
