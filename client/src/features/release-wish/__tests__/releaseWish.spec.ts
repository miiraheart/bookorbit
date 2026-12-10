import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { defaultReleaseProfileSettings, type ReleaseProfileMismatchFailure, type ReleaseProfileSettings } from '@bookorbit/types'
import { i18n } from '@/i18n'
import ReleaseBlockedWords from '../components/ReleaseBlockedWords.vue'
import ReleaseEditionChips from '../components/ReleaseEditionChips.vue'
import ReleaseProfileWishSettings from '../components/ReleaseProfileWishSettings.vue'
import ReleaseTierEditionFields from '../components/ReleaseTierEditionFields.vue'
import { EN } from '../i18n/en'
import { FR } from '../i18n/fr'
import { mergeReleaseWishMessages, useReleaseWishText } from '../i18n'
import { editionFailureText, isEditionFailure } from '../lib/editionFailureText'

const chipProps = { chipClass: 'chip', infoClass: 'info', mutedClass: 'muted', allDramatized: false }

function keysOf(value: object, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, child]) =>
    typeof child === 'object' && child !== null ? keysOf(child as object, `${prefix}${key}.`) : [`${prefix}${key}`],
  )
}

describe('release wish catalogs', () => {
  it('say every message in English and in French', () => {
    expect(keysOf(FR).sort()).toEqual(keysOf(EN).sort())
    for (const key of keysOf(FR)) expect(key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], FR)).not.toBe('')
  })
})

describe('ReleaseEditionChips', () => {
  it('names GraphicAudio, with the publisher in the tooltip', () => {
    const wrapper = mount(ReleaseEditionChips, { props: { ...chipProps, release: { dramatized: true, publisher: 'Graphic Audio LLC' } } })
    const chip = wrapper.get('[data-graphic-audio]')
    expect(chip.text()).toBe('GraphicAudio')
    expect(chip.attributes('title')).toBe('Published by Graphic Audio LLC')
    expect(wrapper.find('[data-dramatized]').exists()).toBe(false)
    expect(wrapper.find('[data-publisher]').exists()).toBe(false)
  })

  it('keeps the dramatized chip for another full-cast production, and names its publisher', () => {
    const wrapper = mount(ReleaseEditionChips, { props: { ...chipProps, release: { dramatized: true, publisher: 'Audible Studios' } } })
    expect(wrapper.get('[data-dramatized]').text()).toBe('Dramatized')
    expect(wrapper.get('[data-publisher]').text()).toBe('Audible Studios')
  })

  it('says nothing for a plain reading with no publisher, or a dramatized list that already says it once', () => {
    expect(mount(ReleaseEditionChips, { props: { ...chipProps, release: { dramatized: false, publisher: null } } }).text()).toBe('')
    const shared = mount(ReleaseEditionChips, { props: { ...chipProps, allDramatized: true, release: { dramatized: true, publisher: null } } })
    expect(shared.find('[data-dramatized]').exists()).toBe(false)
  })
})

describe('editionFailureText', () => {
  const failures: ReleaseProfileMismatchFailure[] = [
    { code: 'productionUnknown', expected: 'dramatized' },
    { code: 'production', expected: 'singleNarrator', actual: 'multi' },
    { code: 'narratorUnknown', expected: ['Kate Reading'] },
    { code: 'narrator', expected: ['Kate Reading'], actual: ['Rob Inglis'] },
    { code: 'excludedNarrator', actual: 'Rob Inglis' },
    { code: 'abridged' },
    { code: 'publisherUnknown', expected: ['GraphicAudio'] },
    { code: 'publisher', expected: ['GraphicAudio'], actual: 'Tantor' },
    { code: 'missingWords', expected: ['retail'] },
    { code: 'forbiddenWord', actual: 'sample' },
    { code: 'blockedWord', actual: 'summary' },
  ]

  it('explains every edition condition in full and in short, and leaves the older codes alone', () => {
    const wrapper = mount({ setup: () => ({ wt: useReleaseWishText() }), template: '<div />' })
    const wt = (wrapper.vm as unknown as { wt: (key: string, params?: Record<string, unknown>) => string }).wt
    for (const failure of failures) {
      expect(isEditionFailure(failure)).toBe(true)
      if (!isEditionFailure(failure)) continue
      expect(editionFailureText(wt, failure, 'MyAnonamouse', false)).not.toMatch(/releaseWish|\{/)
      expect(editionFailureText(wt, failure, 'MyAnonamouse', true)).not.toMatch(/releaseWish|\{/)
    }
    expect(isEditionFailure({ code: 'freeleech' })).toBe(false)
    expect(editionFailureText(wt, { code: 'production', expected: 'dramatized', actual: 'single' }, 'X', false)).toBe(
      'It has one narrator, not a full-cast production.',
    )
    expect(editionFailureText(wt, { code: 'narratorUnknown', expected: ['Kate Reading'] }, 'MyAnonamouse', false)).toBe(
      'MyAnonamouse names no narrator, and the tier wants Kate Reading.',
    )
  })

  it('reads in French once the French catalog is merged', () => {
    mergeReleaseWishMessages('fr')
    const locale = i18n.global.locale as unknown as { value: string }
    const previous = locale.value
    locale.value = 'fr'
    try {
      const wrapper = mount({ setup: () => ({ wt: useReleaseWishText() }), template: '<div />' })
      const wt = (wrapper.vm as unknown as { wt: (key: string, params?: Record<string, unknown>) => string }).wt
      expect(editionFailureText(wt, { code: 'abridged' }, 'X', true)).toBe('Abrégée')
    } finally {
      locale.value = previous
    }
  })
})

describe('ReleaseTierEditionFields', () => {
  it('offers production, unabridged and the name lists for an audiobook, words only for an ebook', () => {
    const audio = mount(ReleaseTierEditionFields, { props: { tierId: 't', conditions: {}, isAudio: true } })
    expect(audio.find('[data-production]').exists()).toBe(true)
    expect(audio.findAll('[data-list]').map((node) => node.attributes('data-list'))).toEqual([
      'narrators',
      'excludeNarrators',
      'publishers',
      'mustContain',
      'mustNotContain',
    ])
    const ebook = mount(ReleaseTierEditionFields, { props: { tierId: 't', conditions: {}, isAudio: false } })
    expect(ebook.find('[data-production]').exists()).toBe(false)
    expect(ebook.findAll('[data-list]').map((node) => node.attributes('data-list'))).toEqual(['mustContain', 'mustNotContain'])
  })

  it('patches production and unabridged, and clears them as undefined', async () => {
    const wrapper = mount(ReleaseTierEditionFields, { props: { tierId: 't', conditions: { unabridgedOnly: true }, isAudio: true } })
    await wrapper.get('[data-production]').setValue('dramatized')
    await wrapper.get('[data-unabridged]').setValue(false)
    expect(wrapper.emitted('patch')).toEqual([[{ production: 'dramatized' }], [{ unabridgedOnly: undefined }]])
  })

  it('adds a typed narrator once, and drops the list when it empties', async () => {
    const wrapper = mount(ReleaseTierEditionFields, { props: { tierId: 't', conditions: { narrators: ['Kate Reading'] }, isAudio: true } })
    const input = wrapper.get('#t-narrators')
    await input.setValue('kate reading, Michael Kramer,')
    expect(wrapper.emitted('patch')?.at(-1)).toEqual([{ narrators: ['kate reading', 'Michael Kramer'] }])

    const cleared = mount(ReleaseTierEditionFields, { props: { tierId: 'u', conditions: { mustContain: ['retail'] }, isAudio: false } })
    await cleared.get('[data-list="mustContain"] button').trigger('click')
    expect(cleared.emitted('patch')?.at(-1)).toEqual([{ mustContain: undefined }])
  })
})

describe('ReleaseProfileWishSettings', () => {
  const tiers = [
    { id: 'a', name: 'GraphicAudio' },
    { id: 'b', name: 'M4B' },
  ]

  function mountSettings(settings: ReleaseProfileSettings = defaultReleaseProfileSettings(), list = tiers) {
    return mount(ReleaseProfileWishSettings, { props: { mediaKind: 'audiobook', settings, tiers: list } })
  }

  it('says it is for watched books only, and lists the tiers as ranks', () => {
    const wrapper = mountSettings()
    expect(wrapper.text()).toContain('These apply to watched books only.')
    expect(wrapper.findAll('[data-cutoff] option').map((option) => option.text())).toEqual(['Rank 1: GraphicAudio', 'Rank 2: M4B'])
    expect(wrapper.find('[data-alert-rank]').exists()).toBe(false)
  })

  it('reports each change as the whole settings of its medium', async () => {
    const wrapper = mountSettings()
    await wrapper.get('[data-cutoff]').setValue('2')
    await wrapper.get('[data-lower-rank]').setValue('takeAndWatch')
    await wrapper.get('[data-found-action]').setValue('alertAndDownload')
    await wrapper.get('[data-patience]').setValue('90')
    const updates = wrapper.emitted<[string, ReleaseProfileSettings]>('update')!
    expect(updates.map(([, settings]) => settings)).toEqual([
      { ...defaultReleaseProfileSettings(), cutoffRank: 2 },
      { ...defaultReleaseProfileSettings(), lowerRank: 'takeAndWatch' },
      { ...defaultReleaseProfileSettings(), foundAction: 'alertAndDownload' },
      { ...defaultReleaseProfileSettings(), patienceDays: 90 },
    ])
    expect(updates[0]![0]).toBe('audiobook')
  })

  it('asks for a rank floor only when alerting down to a rank, and turns patience off when emptied', async () => {
    const wrapper = mountSettings({ ...defaultReleaseProfileSettings(), alertMode: 'atOrAbove', patienceDays: 30 })
    expect(wrapper.find('[data-alert-rank]').exists()).toBe(true)
    await wrapper.get('[data-patience]').setValue('')
    expect(wrapper.emitted<[string, ReleaseProfileSettings]>('update')!.at(-1)![1].patienceDays).toBeNull()
  })

  it('asks for a tier first when the profile has none', () => {
    const wrapper = mountSettings(defaultReleaseProfileSettings(), [])
    expect(wrapper.find('[data-no-tiers]').exists()).toBe(true)
    expect(wrapper.find('[data-cutoff]').exists()).toBe(false)
  })
})

describe('ReleaseBlockedWords', () => {
  it('adds words once each, whatever their case', async () => {
    const wrapper = mount(ReleaseBlockedWords, { props: { words: ['summary'] } })
    await wrapper.get('#release-blocked-words').setValue('Summary, study guide,')
    expect(wrapper.emitted<[string[]]>('update')!.at(-1)).toEqual([['Summary', 'study guide']])
  })
})
