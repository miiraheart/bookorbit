import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import BookCoverArtwork from '@/features/book/components/BookCoverArtwork.vue'
import AchievementBookCover from '@/features/achievements/components/AchievementBookCover.vue'
import HistoryCover from '@/features/reading-history/components/HistoryCover.vue'
import AnnotationBookThumb from '@/features/annotations/components/AnnotationBookThumb.vue'
import AiJobCover from '@/features/ai/components/AiJobCover.vue'
import RequestCover from '@/features/book-requests/components/RequestCover.vue'

vi.mock('@/features/book/composables/useCoverVersions', () => ({
  useCoverVersions: () => ({ coverUrl: (id: number) => `/covers/${id}.jpg` }),
}))

/**
 * Fork rule: a book's cover is drawn by BookCoverArtwork wherever it shows, so a missing or broken
 * cover gets the same placeholder art and the same display mode on every page. These small cover
 * parts keep their own frame and sizing and hand the picture to it.
 */
describe('cover parts draw through BookCoverArtwork', () => {
  it('achievement cover', () => {
    const art = mount(AchievementBookCover, { props: { bookId: 7 } }).getComponent(BookCoverArtwork)
    expect(art.props('src')).toBe('/covers/7.jpg')
    expect(art.props('spine')).toBe(false)
  })

  it('reading history cover, with the book named on its placeholder', () => {
    const item = {
      id: 1,
      bookId: 7,
      title: 'Dune',
      authors: ['Frank Herbert'],
      coverVersion: null,
      format: 'epub',
      removedAt: null,
      seriesName: null,
      seriesIndex: null,
    }
    const art = mount(HistoryCover, { props: { item } }).getComponent(BookCoverArtwork)
    expect(art.props('src')).toBe('/covers/7.jpg')
    expect(art.props('title')).toBe('Dune')
  })

  it('reading history cover of a removed book draws the placeholder', () => {
    const item = {
      id: 1,
      bookId: null,
      title: 'Gone',
      authors: [],
      coverVersion: null,
      format: null,
      removedAt: '2026-01-01',
      seriesName: null,
      seriesIndex: null,
    }
    expect(mount(HistoryCover, { props: { item } }).getComponent(BookCoverArtwork).props('hasCover')).toBe(false)
  })

  it('annotation thumbnail', () => {
    const art = mount(AnnotationBookThumb, { props: { bookId: 7, title: 'Dune' } }).getComponent(BookCoverArtwork)
    expect(art.props('src')).toBe('/covers/7.jpg')
    expect(art.props('alt')).toBe('Dune')
  })

  it('job cover, with or without an image', () => {
    expect(
      mount(AiJobCover, { props: { src: '/x.jpg' } })
        .getComponent(BookCoverArtwork)
        .props('hasCover'),
    ).toBe(true)
    expect(
      mount(AiJobCover, { props: { src: null } })
        .getComponent(BookCoverArtwork)
        .props('hasCover'),
    ).toBe(false)
  })

  it('request cover', () => {
    const art = mount(RequestCover, { props: { src: 'https://example.test/c.jpg', mediaKind: 'audiobook', title: 'Dune' } }).getComponent(
      BookCoverArtwork,
    )
    expect(art.props('src')).toBe('https://example.test/c.jpg')
    expect(art.props('isAudio')).toBe(true)
    expect(art.props('title')).toBe('Dune')
  })

  it('small cover parts keep cropping to their frame whatever the reader picked for book cards', () => {
    const item = {
      id: 1,
      bookId: 7,
      title: 'Dune',
      authors: [],
      coverVersion: null,
      format: 'epub',
      removedAt: null,
      seriesName: null,
      seriesIndex: null,
    }
    const parts = [
      mount(AchievementBookCover, { props: { bookId: 7 } }),
      mount(HistoryCover, { props: { item } }),
      mount(AnnotationBookThumb, { props: { bookId: 7 } }),
      mount(AiJobCover, { props: { src: '/x.jpg' } }),
      mount(RequestCover, { props: { src: '/x.jpg', mediaKind: 'ebook' } }),
    ]
    expect(parts.map((part) => part.getComponent(BookCoverArtwork).props('mode'))).toEqual(Array(parts.length).fill('fill-crop'))
  })

  it('draws bare art, never an "Untitled" label, when a part does not know the title', () => {
    const parts = [
      mount(AchievementBookCover, { props: { bookId: 7 } }),
      mount(AnnotationBookThumb, { props: { bookId: 7 } }),
      mount(AiJobCover, { props: { src: '/x.jpg' } }),
      mount(RequestCover, { props: { src: '/x.jpg', mediaKind: 'ebook' } }),
    ]
    expect(parts.map((part) => part.getComponent(BookCoverArtwork).props('title'))).toEqual(Array(parts.length).fill(''))
  })
})
