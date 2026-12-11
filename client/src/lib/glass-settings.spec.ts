import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WALLPAPER_IDS } from '@bookorbit/types'
import en from '@/locales/en.json'
import fr from '@/locales/fr.json'
import { BUILT_IN_WALLPAPERS, PICTURE_WALLPAPERS, isPhotoWallpaper, pictureWallpaperUrl, wallpaperLabelKey } from './glass-settings'

const css = readFileSync(resolve(process.cwd(), 'src/assets/theme/styles/glass-wallpaper.css'), 'utf8')

function lookup(catalog: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], catalog)
}

describe('glass wallpapers', () => {
  it('ships every painted picture as a full image and a thumbnail, and paints it from the stylesheet', () => {
    for (const id of PICTURE_WALLPAPERS) {
      expect(existsSync(resolve(process.cwd(), `public${pictureWallpaperUrl(id, 'full')}`))).toBe(true)
      expect(existsSync(resolve(process.cwd(), `public${pictureWallpaperUrl(id, 'thumb')}`))).toBe(true)
      expect(css).toContain(`[data-wallpaper='${id}'] {\n  --wallpaper-image: url('${pictureWallpaperUrl(id, 'full')}');`)
    }
  })

  it('draws every gradient in CSS and names every wallpaper in English and French', () => {
    for (const id of BUILT_IN_WALLPAPERS) expect(css).toContain(`--wallpaper-image: var(--wallpaper-${id});`)
    const missing = WALLPAPER_IDS.flatMap((id) => [en, fr].filter((catalog) => typeof lookup(catalog, wallpaperLabelKey(id)) !== 'string').map(() => id))
    expect(missing).toEqual([])
  })

  it('keeps gradients, pictures and the upload apart', () => {
    expect([...BUILT_IN_WALLPAPERS, ...PICTURE_WALLPAPERS].sort()).toEqual(WALLPAPER_IDS.filter((id) => id !== 'none' && id !== 'custom').sort())
    expect(WALLPAPER_IDS.filter(isPhotoWallpaper)).toEqual(['flames', 'rings', 'chroma', 'citrus', 'celestials', 'custom'])
  })
})
