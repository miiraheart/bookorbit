import { authorWorks, worksToWatch, type AuthorWork } from './author-works';

function book(id: number, title: string, release: string | null, extra: Record<string, unknown> = {}) {
  return { id, title, slug: `b-${id}`, release_date: release, image: null, contributions: [], audio: [], ebook: [], book_series: [], ...extra };
}

describe('author works', () => {
  it('drops box sets, omnibuses, summaries and repeats, and reads series, ISBN and audio date', () => {
    const works = authorWorks({
      id: 1,
      name: 'Pierce Brown',
      slug: 'pierce-brown',
      books: [
        book(10, 'Red God', '2026-12-01', {
          audio: [{ asin: 'A', release_date: '2026-12-08', contributions: [] }],
          ebook: [{ isbn_13: '9780000000001', release_date: null }],
          book_series: [{ position: 7, series: { id: 5, name: 'Red Rising', canonical_id: null } }],
        }),
        book(11, 'Red Rising Trilogy Box Set', '2016-01-01'),
        book(12, 'Summary of Red Rising', '2017-01-01'),
        book(13, 'Red Rising Saga Books 1-3', '2018-01-01'),
        book(10, 'Red God', '2026-12-01'),
        book(14, 'Untitled Novel', null),
      ],
    });
    expect(works.map((work) => work.hardcoverBookId)).toEqual([10, 14]);
    expect(works[0]).toMatchObject({ seriesName: 'Red Rising', position: 7, isbn13: '9780000000001', audioReleaseDate: '2026-12-08' });
  });

  it('watches only upcoming books on the first sync, then any new dated book from the last two months', () => {
    const work = (id: number, releaseDate: string | null): AuthorWork => ({
      hardcoverBookId: id,
      slug: null,
      title: `B${id}`,
      releaseDate,
      audioReleaseDate: null,
      isbn13: null,
      seriesName: null,
      position: null,
    });
    const works = [work(1, '2020-01-01'), work(2, '2026-11-01'), work(3, '2027-03-01'), work(4, null), work(5, '2026-10-01')];
    expect(worksToWatch(works, () => true, true, '2026-12-11').map((entry) => entry.hardcoverBookId)).toEqual([3]);
    expect(worksToWatch(works, (entry) => entry.hardcoverBookId !== 3, false, '2026-12-11').map((entry) => entry.hardcoverBookId)).toEqual([2]);
  });
});
