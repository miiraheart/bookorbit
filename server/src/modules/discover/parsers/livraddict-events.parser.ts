import { squash } from './goodreads-page-utils';

/** A book of a Livraddict prize page: its category, and whether it won or is a nominee. */
export interface LivraddictPrizeBook {
  category: string;
  role: 'winner' | 'nominee';
  title: string;
  author: string;
  coverUrl: string | null;
}

/** A book the Livraddict book club read or will read, newest first. */
export interface LivraddictClubBook {
  date: string;
  theme: string | null;
  title: string;
  author: string;
  coverUrl: string | null;
  upcoming: boolean;
}

function text(html: string): string {
  return squash(
    html
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, '')
      .replace(/&#0?39;|&#x27;|&apos;|&rsquo;/gi, "'")
      .replace(/&quot;/g, '"')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&'),
  );
}

/** The French title alone: the original one Livraddict adds in brackets is left out. */
const title = (html: string) => text(html.replace(/\s*\(<span class="titre_vo">.*?<\/span>\)/g, ''));

const cover = (src: string | undefined) => (src && /^https:\/\/img\.livraddict\.com\//.test(src) ? src : null);

/** The category blocks of a prize page: "Catégorie X" headings and what follows them, in order. */
function categories(html: string): { name: string; body: string }[] {
  const heads = [...html.matchAll(/<(h2|h4)[^>]*>(?:<a [^>]*>)?\s*Catégorie\s+([^<]+)/g)];
  return heads.map((head, index) => ({
    name: squash(head[2]!),
    body: html.slice(head.index! + head[0].length, heads[index + 1]?.index ?? html.length),
  }));
}

/**
 * A Prix Livraddict year page. While members read, each category lists its nominees; once votes are in, the
 * winner ("And the winner is...") and the runners-up in its table, who count as nominees.
 */
export function parseLivraddictPrize(html: string): LivraddictPrizeBook[] {
  return categories(html).flatMap(({ name, body }): LivraddictPrizeBook[] => {
    if (body.includes('And the winner is')) {
      const winner = /<h3><a href="\/biblio\/[^"]+"[^>]*><strong>(.*?)<\/strong><\/a><span[^>]*><a [^>]*>([^<]+)<\/a>/.exec(body);
      const image = /<img src="([^"]+)"/.exec(body)?.[1];
      const runners = [
        ...body.matchAll(/<tr><td>\d+\S*<\/td><td><a href="\/biblio\/[^"]+"><strong>(.*?)<\/strong><\/a>\s*-\s*<a [^>]*>([^<]+)<\/a>/g),
      ];
      return [
        ...(winner ? [{ category: name, role: 'winner' as const, title: title(winner[1]!), author: text(winner[2]!), coverUrl: cover(image) }] : []),
        ...runners.map((row) => ({ category: name, role: 'nominee' as const, title: title(row[1]!), author: text(row[2]!), coverUrl: null })),
      ];
    }
    return [...body.matchAll(/<h3><a href="\/biblio\/[^"]+"[^>]*><strong>(.*?)<\/strong><br \/>([^<]*)<\/a><\/h3>.*?<img src="([^"]+)"/gs)].map(
      (row) => ({
        category: name,
        role: 'nominee' as const,
        title: title(row[1]!),
        author: firstAuthor(text(row[2]!)),
        coverUrl: cover(row[3]),
      }),
    );
  });
}

const firstAuthor = (authors: string) => squash(authors.split(/,| et /)[0] ?? authors);

const NAME_WORD = /^(?:[A-ZÀ-ÖØ-Þ][\p{L}.'-]*|de|du|des|d'|von|van|le|la|ben|el)$/u;

/**
 * "Le cottage de Noël de Sarah Morgan": the title and the author split at the " de " that leaves a name of two
 * capitalised words or more after it, looked for from the end ("Delphine de Vigan" keeps her particle).
 */
export function splitTitleAuthor(line: string): { title: string; author: string } | null {
  const cuts = [...line.matchAll(/ (?:de|d') ?/g)].map((match) => ({ at: match.index!, end: match.index! + match[0].length })).reverse();
  for (const cut of cuts) {
    const author = line.slice(cut.end).trim();
    const words = author.split(/\s+/);
    const capitals = words.filter((word) => /^[A-ZÀ-ÖØ-Þ]/.test(word)).length;
    if (capitals >= 2 && words.every((word) => NAME_WORD.test(word))) return { title: line.slice(0, cut.at).trim(), author: firstAuthor(author) };
  }
  return null;
}

/** The Livraddict book club page: the coming sessions, then the past ones, newest first. */
export function parseLivraddictBookclub(html: string): LivraddictClubBook[] {
  const next = html.indexOf('id="bookClub_next"');
  const items = [
    ...html.matchAll(/<li><div class="bookClub_coverArchives"><img src="([^"]*)"[^>]*\/><\/div><h4>([^<]+)<\/h4>(?:<h5>([^<]*)<\/h5>)?(.*?)<\/li>/gs),
  ];
  const archives = html.indexOf('Archives des discussions');
  return items.flatMap((item) => {
    const upcoming = next >= 0 && item.index! > next && (archives < 0 || item.index! < archives);
    const theme = item[3] ? squash(text(item[3]).replace(/^Thème\s*:\s*/, '')) || null : null;
    return [...item[4]!.matchAll(/<a href="\/biblio\/livre\/[^"]+">([^<]+)<\/a>/g)].flatMap((link) => {
      const split = splitTitleAuthor(text(link[1]!));
      return split ? [{ date: squash(item[2]!), theme, ...split, coverUrl: cover(item[1]), upcoming }] : [];
    });
  });
}
