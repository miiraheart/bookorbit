import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import WallpaperPicker from '../WallpaperPicker.vue'

const themeStore = reactive({
  wallpaper: 'aurora' as string,
  wallpaperVersion: 0,
  wallpaperOwner: 0,
  setWallpaper: vi.fn<(id: string) => void>((id: string) => {
    themeStore.wallpaper = id
  }),
  setWallpaperVersion: vi.fn<(version: number, owner: number) => void>((version: number, owner: number) => {
    themeStore.wallpaperVersion = version
    themeStore.wallpaperOwner = version > 0 ? owner : 0
  }),
})

const apiMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()

vi.mock('@/stores/theme', () => ({ useThemeStore: () => themeStore }))
vi.mock('@/lib/api', () => ({ api: (url: string, init?: RequestInit) => apiMock(url, init) }))
vi.mock('@/features/auth/composables/useAuth', async () => {
  const { ref } = await import('vue')
  return { useAuth: () => ({ user: ref({ id: 3 }) }) }
})

function picture(name = 'beach.jpg', type = 'image/jpeg', size = 2048) {
  return new File([new Uint8Array(size)], name, { type })
}

async function chooseFile(wrapper: ReturnType<typeof mount>, file: File) {
  const input = wrapper.get('input[type=file]')
  Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
  await input.trigger('change')
  await flushPromises()
}

describe('WallpaperPicker', () => {
  beforeEach(() => {
    themeStore.wallpaper = 'aurora'
    themeStore.wallpaperVersion = 0
    themeStore.wallpaperOwner = 0
    themeStore.setWallpaper.mockClear()
    themeStore.setWallpaperVersion.mockClear()
    apiMock.mockReset()
    apiMock.mockResolvedValue(new Response(null, { status: 404 }))
  })

  it('offers none and the six built-in wallpapers, the current one pressed, and no picture tile before an upload', async () => {
    const wrapper = mount(WallpaperPicker)
    await flushPromises()

    const tiles = wrapper.findAll('[data-wallpaper-tile]')
    expect(tiles.map((tile) => tile.attributes('data-wallpaper-tile'))).toEqual([
      'none',
      'aurora',
      'lagoon',
      'dusk',
      'meadow',
      'ember',
      'nebula',
      'flames',
      'rings',
      'chroma',
      'citrus',
      'celestials',
    ])
    expect(tiles.map((tile) => tile.attributes('aria-pressed')).filter((pressed) => pressed === 'true')).toHaveLength(1)
    expect(tiles[1]!.attributes('aria-pressed')).toBe('true')
    expect(tiles[2]!.find('.wallpaper-tile').attributes('style')).toContain('var(--wallpaper-lagoon)')

    await tiles[3]!.trigger('click')
    expect(themeStore.setWallpaper).toHaveBeenCalledWith('dusk')
  })

  it('offers the painted pictures as a gallery of thumbnails, one click to apply, with the upload beside them', async () => {
    const wrapper = mount(WallpaperPicker)
    await flushPromises()

    const gallery = wrapper.get('[data-wallpaper-group="pictures"]')
    expect(gallery.text()).toContain('Pictures')
    const thumbs = gallery.findAll('[data-wallpaper-tile]')
    expect(thumbs.map((tile) => tile.attributes('aria-label'))).toEqual(['Flames', 'Rings', 'Chroma', 'Citrus', 'Celestials'])
    expect(thumbs[0]!.find('.wallpaper-tile').attributes('style')).toContain('/wallpapers/thumbs/flames.webp')

    await thumbs[4]!.trigger('click')
    expect(themeStore.setWallpaper).toHaveBeenCalledWith('celestials')
    expect(wrapper.find('[data-wallpaper-drop]').exists()).toBe(true)
  })

  it('learns the version of a picture uploaded from another device', async () => {
    apiMock.mockResolvedValue(new Response('webp', { status: 200, headers: { etag: '"1765400000123"' } }))

    const wrapper = mount(WallpaperPicker)
    await flushPromises()

    expect(apiMock).toHaveBeenCalledWith('/api/v1/users/3/wallpaper', undefined)
    expect(themeStore.setWallpaperVersion).toHaveBeenCalledWith(1765400000123, 3)
    const custom = wrapper.get('[data-wallpaper-tile="custom"] .wallpaper-tile')
    expect(custom.attributes('style')).toContain('/api/v1/users/3/wallpaper?v=1765400000123')
  })

  it('uploads a chosen picture and switches to it', async () => {
    const wrapper = mount(WallpaperPicker)
    await flushPromises()
    apiMock.mockResolvedValueOnce(new Response(JSON.stringify({ version: 42 }), { status: 201 }))

    await chooseFile(wrapper, picture())

    const [url, init] = apiMock.mock.calls.at(-1)!
    expect(url).toBe('/api/v1/users/me/wallpaper')
    expect(init!.method).toBe('POST')
    expect((init!.body as FormData).get('file')).toBeInstanceOf(File)
    expect(themeStore.setWallpaperVersion).toHaveBeenCalledWith(42, 3)
    expect(themeStore.setWallpaper).toHaveBeenCalledWith('custom')
    expect(wrapper.find('[data-wallpaper-tile="custom"]').exists()).toBe(true)
  })

  it.each([
    ['an SVG', picture('logo.svg', 'image/svg+xml'), 'Choose an image file'],
    ['a text file', picture('notes.txt', 'text/plain'), 'Choose an image file'],
    ['a picture over 10 MB', picture('huge.jpg', 'image/jpeg', 10 * 1024 * 1024 + 1), 'The picture is larger than 10 MB'],
  ])('refuses %s before sending it', async (_label, file, message) => {
    const wrapper = mount(WallpaperPicker)
    await flushPromises()
    apiMock.mockClear()

    await chooseFile(wrapper, file)

    expect(apiMock).not.toHaveBeenCalled()
    expect(wrapper.get('[role=alert]').text()).toBe(message)
  })

  it('says so when the server refuses the picture', async () => {
    const wrapper = mount(WallpaperPicker)
    await flushPromises()
    apiMock.mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Invalid image file' }), { status: 400 }))

    await chooseFile(wrapper, picture())

    expect(wrapper.get('[role=alert]').text()).toBe('Could not upload the picture')
    expect(themeStore.setWallpaper).not.toHaveBeenCalled()
  })

  it('removes the picture and falls back to the default wallpaper', async () => {
    themeStore.wallpaper = 'custom'
    themeStore.wallpaperVersion = 42
    themeStore.wallpaperOwner = 3
    const wrapper = mount(WallpaperPicker)
    await flushPromises()
    apiMock.mockResolvedValueOnce(new Response(null, { status: 204 }))

    const remove = wrapper.findAll('button').find((button) => button.text() === 'Remove')!
    await remove.trigger('click')
    await flushPromises()

    expect(apiMock).toHaveBeenLastCalledWith('/api/v1/users/me/wallpaper', { method: 'DELETE' })
    expect(themeStore.setWallpaperVersion).toHaveBeenCalledWith(0, 0)
    expect(themeStore.setWallpaper).toHaveBeenCalledWith('aurora')
    expect(wrapper.find('[data-wallpaper-tile="custom"]').exists()).toBe(false)
  })
})
