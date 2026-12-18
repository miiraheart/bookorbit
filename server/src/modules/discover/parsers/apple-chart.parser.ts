import { safeCover, squash } from '../../goodreads-http/parsers/goodreads-page-utils';

/** One book of an Apple Books top chart. */
export interface AppleBook {
  appleId: string;
  title: string;
  author: string;
  coverUrl: string | null;
  /** The EAN Apple puts in the cover's file name, when it does. */
  isbn13: string | null;
  publishedYear: number | null;
}

interface Label {
  label?: unknown;
}

interface AppleEntry {
  'im:name'?: Label;
  'im:artist'?: Label;
  'im:image'?: Label[];
  'im:releaseDate'?: Label;
  id?: { attributes?: { 'im:id'?: unknown } };
}

/** The EAN starts the image's file name (`9782017349563.jpg` or `9782017349563-001-x.jpeg`), before the size segment. */
const EAN_RE = /\/(97[89]\d{10})[^/\d][^/]*\/[^/]+$/;
const SIZE_RE = /\/\d+x\d+bb\.\w+$/;

const text = (value: Label | undefined) => (typeof value?.label === 'string' ? squash(value.label) : '');

/** A French-language ISBN: group 2 (978-2) or 979-10. */
export function isFrenchIsbn(isbn13: string | null): boolean {
  return isbn13 !== null && /^(9782|97910)/.test(isbn13);
}

/** The books of an `itunes.apple.com/{country}/rss/toppaidebooks/.../json` answer, in chart order; anything else gives none. */
export function parseAppleChart(body: string): AppleBook[] {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return [];
  }
  const entries = (data as { feed?: { entry?: unknown } } | null)?.feed?.entry;
  if (!Array.isArray(entries)) return [];
  return (entries as AppleEntry[]).flatMap((entry) => {
    const appleId = entry.id?.attributes?.['im:id'];
    const title = text(entry['im:name']);
    if (typeof appleId !== 'string' || !/^\d+$/.test(appleId) || !title) return [];
    const image = entry['im:image']?.at(-1)?.label;
    const src = typeof image === 'string' ? image : '';
    const year = Number(text(entry['im:releaseDate']).slice(0, 4));
    return [
      {
        appleId,
        title,
        author: text(entry['im:artist']),
        coverUrl: src ? safeCover(src.replace(SIZE_RE, '/600x600bb.jpg')) : null,
        isbn13: EAN_RE.exec(src)?.[1] ?? null,
        publishedYear: Number.isInteger(year) && year > 1000 ? year : null,
      },
    ];
  });
}
