import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomReaderTheme } from '@bookorbit/types'

const apiMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<unknown>>())
vi.mock('@/lib/api', () => ({ api: apiMock }))
const authUser = vi.hoisted(() => ({ value: { id: 4, settings: { syncReaderPreferences: true } as Record<string, unknown> } }))
vi.mock('@/features/auth/composables/useAuth', () => ({ useAuth: () => ({ user: authUser }) }))

import { flushReaderSettingsSaves, resetReaderSettingsSavers } from '../../shared/lib/reader-settings-saver'
import { json, sentChange } from '../../shared/lib/__tests__/fake-reader-server'
import { resetCustomThemes, useCustomThemes } from '../composables/useCustomThemes'
import { mount } from '@vue/test-utils'
import CustomThemeEditor from '../components/CustomThemeEditor.vue'

const PATH = '/api/v1/reader/custom-themes'
const calm: CustomReaderTheme = { id: 't-a-aaaa', name: 'Calm', bg: '#f4efe4', fg: '#2b2620', link: '#1f5f8b', highlight: '#ffd54f' }
const night: CustomReaderTheme = { id: 't-b-bbbb', name: 'Night', bg: '#101418', fg: '#e8e6e3', link: '#8ab4f8', highlight: '#5c6bc0' }

function sent() {
  return apiMock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')
    .map(([path, init]) => sentChange(path as string, init as RequestInit))
}

/** Keeps the list as the server would: sets and deletes by id, and answers with what it kept. */
function serverWith(start: CustomReaderTheme[], refuse: string[] = []) {
  const kept = new Map(start.map((theme) => [theme.id, theme]))
  apiMock.mockImplementation(async (path: unknown, init?: unknown) => {
    if ((init as RequestInit | undefined)?.method === 'PATCH') {
      const body = sentChange(path as string, init as RequestInit).body as { set: Record<string, Omit<CustomReaderTheme, 'id'>>; unset?: string[] }
      for (const [id, content] of Object.entries(body.set)) if (!refuse.includes(id)) kept.set(id, { id, ...content })
      for (const id of body.unset ?? []) kept.delete(id)
      return json({ settings: Object.fromEntries(kept), refused: Object.keys(body.set).filter((id) => refuse.includes(id)) })
    }
    if (path === PATH) return json({ themes: [...kept.values()] })
    return json({})
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  authUser.value = { id: 4, settings: { syncReaderPreferences: true } }
  serverWith([night])
})

afterEach(async () => {
  await flushReaderSettingsSaves()
  resetReaderSettingsSavers()
  resetCustomThemes()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('custom page colours of the account', () => {
  it('loads the list the server keeps', async () => {
    const store = useCustomThemes()
    await store.load()
    expect(store.themes.value).toEqual([night])
  })

  it('saves an added theme as created, without its id in the theme, and an edit and a delete per theme', async () => {
    serverWith([])
    const store = useCustomThemes()
    store.add(calm)
    expect(store.themes.value).toEqual([calm])
    await flushReaderSettingsSaves()
    store.edit({ ...calm, name: 'Calm 2' })
    await flushReaderSettingsSaves()
    store.remove(calm.id)
    await flushReaderSettingsSaves()
    const { id: _id, ...content } = calm
    expect(sent().map((call) => call.path)).toEqual([PATH, PATH, PATH])
    expect(sent()[0]!.body).toMatchObject({ set: { [calm.id]: content }, createOnly: [calm.id] })
    expect(sent()[1]!.body).toMatchObject({ set: { [calm.id]: { ...content, name: 'Calm 2' } } })
    expect(sent()[1]!.body).not.toHaveProperty('createOnly')
    expect(sent()[2]!.body).toMatchObject({ set: {}, unset: [calm.id] })
    expect(store.themes.value).toEqual([])
  })

  it('keeps a theme the server refused as not saved, shown with its name, instead of dropping it', async () => {
    serverWith([], [calm.id])
    const store = useCustomThemes()
    store.add(calm)
    await flushReaderSettingsSaves()
    expect(store.themes.value).toEqual([])
    expect(store.unsaved.value).toEqual([calm])
    const editor = mount(CustomThemeEditor, { props: { themeName: 'default' } })
    const row = editor.get('[data-unsaved-theme]')
    expect(row.text()).toContain('Calm')
    expect(row.text()).toContain('12')
    await row.get('button').trigger('click')
    expect(store.unsaved.value).toEqual([])
    editor.unmount()
  })

  it('keeps the list on this device only while settings do not sync', async () => {
    authUser.value = { id: 4, settings: { syncReaderPreferences: false } }
    const store = useCustomThemes()
    store.add(calm)
    await flushReaderSettingsSaves()
    expect(sent()).toEqual([])
    expect(useCustomThemes().themes.value).toEqual([calm])
  })

  it('shares one list between every surface that shows it', () => {
    const reader = useCustomThemes()
    const settingsPage = useCustomThemes()
    reader.add(calm)
    expect(settingsPage.themes.value).toEqual([calm])
  })
})
