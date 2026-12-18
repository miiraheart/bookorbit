import { squash } from '../../goodreads-http/parsers/goodreads-page-utils';

/** A book a French reader list names, by title and author. */
export interface ListedTitle {
  title: string;
  author: string;
}

const ROW_RE =
  /<tr><td><span class="-extrabold">\d+<\/span><\/td><td><h3[^>]*><a href="\/biblio\/livre\/[^"]+">([^<]+)<\/a><\/h3><p class="authors m0">(.*?)<\/p>/g;

function decode(text: string): string {
  return squash(
    text
      .replace(/&#0?39;|&#x27;|&apos;/gi, "'")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&'),
  );
}

/** A Livraddict genre top (`toplivres.php`), best rated first: each book with its first author. */
export function parseLivraddictTop(html: string): ListedTitle[] {
  return [...html.matchAll(ROW_RE)].flatMap(([, title, authors]) => {
    const author = /<a [^>]*>([^<]+)<\/a>/.exec(authors)?.[1];
    return title && author ? [{ title: decode(title), author: decode(author) }] : [];
  });
}

interface ParisRecord {
  titre?: unknown;
  auteur?: unknown;
}

/** Paris libraries' most reserved titles (Opendatasoft records), most reserved first; "Lemaitre, Pierre" reads "Pierre Lemaitre". */
export function parseParisReserved(body: string): ListedTitle[] {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return [];
  }
  const results = (data as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return [];
  return (results as ParisRecord[]).flatMap((record) => {
    if (typeof record.titre !== 'string' || typeof record.auteur !== 'string') return [];
    const [last, first] = record.auteur.split(',').map((part) => squash(part));
    const title = squash(record.titre);
    return title && last ? [{ title, author: first ? `${first} ${last}` : last }] : [];
  });
}
