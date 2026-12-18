import { squash } from '../../goodreads-http/parsers/goodreads-page-utils';

/** One book of a nooSFere monthly releases page. */
export interface NoosfereListed {
  numLivre: string;
  title: string;
  author: string;
}

/** What a nooSFere book page says about that edition. */
export interface NoosfereBook {
  isbn13: string | null;
  /** A new edition of a book published before: not a new release. */
  reissue: boolean;
  /** nooSFere's tags, lower case: `fantasy`, `science-fiction`, `fantastique`, `origine : France`... */
  tags: string[];
}

const LISTED_RE = /numlivre=(\d+)'>([^<]+)<\/a>,\s*<a [^>]*NumAuteur=-?\d+[^>]*>([^<]+)<\/a>/gi;
const TAG_RE = /class='undertag'[^>]*>([^<]+)</gi;
const ISBN_RE = /ISBN\s*:\s*(97[89][\d-]{10,14})/;

function decode(text: string): string {
  return squash(
    text
      .replace(/&#x27;|&#39;/gi, "'")
      .replace(/&amp;/g, '&')
      .replace(/&nbsp;/g, ' '),
  );
}

/** nooSFere writes last names in capitals: "Mathieu GUIBÉ" reads "Mathieu Guibé", "R.F. KUANG" "R.F. Kuang". */
function nameCase(name: string): string {
  return name.replace(/\p{Lu}[\p{Lu}'’-]+/gu, (word) =>
    word.length > 1 && word === word.toUpperCase() ? word[0] + word.slice(1).toLowerCase() : word,
  );
}

/** The books of a month's releases page in page order, each edition once; the same title and author twice is one book. */
export function parseNoosfereMonth(html: string): NoosfereListed[] {
  const seen = new Set<string>();
  const books: NoosfereListed[] = [];
  for (const [, numLivre, rawTitle, rawAuthor] of html.matchAll(LISTED_RE)) {
    const title = decode(rawTitle);
    const author = nameCase(decode(rawAuthor));
    const key = `${title}|${author}`.toLowerCase();
    if (!title || seen.has(key)) continue;
    seen.add(key);
    books.push({ numLivre, title, author });
  }
  return books;
}

/** A book page: its ISBN, whether it is a reissue, and its tags. */
export function parseNoosfereBook(html: string): NoosfereBook {
  const isbn = ISBN_RE.exec(html)?.[1].replace(/-/g, '') ?? null;
  return {
    isbn13: isbn && /^\d{13}$/.test(isbn) ? isbn : null,
    reissue: /[>\s]Réédition[<\s]/.test(html),
    tags: [...html.matchAll(TAG_RE)].map(([, tag]) => decode(tag).toLowerCase()),
  };
}
