import { isIsbn13, releaseDate, type DatedRelease } from '../discover-releases';
import { squash } from './goodreads-page-utils';

/** A publisher's announcement on Nouveautes Editeurs, with what the shelves filter on. */
export interface BnfRelease extends DatedRelease {
  collection: string | null;
  /** Declared for children or teenagers. */
  youth: boolean;
  /** A new edition of a book already out (a pocket or collector reissue). */
  reissue: boolean;
}

export interface BnfResults {
  total: number;
  books: BnfRelease[];
}

interface BnfAuthor {
  nom?: unknown;
  prenom?: unknown;
}

interface BnfModel {
  titre?: unknown;
  datePrevuePublication?: unknown;
  nomEditeur?: unknown;
  nomCollection?: unknown;
  auteur?: BnfAuthor[] | null;
  donneesMaterielles?: { ean?: unknown }[] | null;
  jeunesse?: unknown;
  nouvelleEdition?: unknown;
  pubImageNE?: unknown;
  desactiverimages?: unknown;
  idC1?: unknown;
}

const SESSION_ID_RE = /;jsessionid=([0-9A-F]{16,64})\b/;
const SESSION_RE = /var session = (\{.*?\});\s*\n/s;

const text = (value: unknown) => (typeof value === 'string' ? squash(value) : '');

/** The session id the site writes into its links: the search runs inside that session. */
export function parseBnfSessionId(html: string): string | null {
  return SESSION_ID_RE.exec(html)?.[1] ?? null;
}

export const bnfCoverUrl = (imageId: string) =>
  `https://nouveautes-editeurs.bnf.fr/image.html?app=NE&idImage=${imageId}&maxlargeur=200&maxhauteur=360&couverture=1&type=thumbnaildetail&typeDoc=4`;

function author(model: BnfModel): string {
  const first = model.auteur?.[0];
  return first ? squash(`${text(first.prenom)} ${text(first.nom)}`) : '';
}

function cover(model: BnfModel): string | null {
  const id = text(model.idC1);
  return model.pubImageNE === 'O' && model.desactiverimages !== true && /^\d+$/.test(id) ? bnfCoverUrl(id) : null;
}

function release(model: BnfModel): BnfRelease | null {
  const isbn13 = model.donneesMaterielles?.find((data) => isIsbn13(data.ean))?.ean;
  const publishedDate = releaseDate(model.datePrevuePublication);
  const title = text(model.titre);
  if (!isIsbn13(isbn13) || !publishedDate || !title) return null;
  return {
    isbn13,
    title,
    author: author(model),
    publisher: text(model.nomEditeur),
    coverUrl: cover(model),
    publishedDate,
    collection: text(model.nomCollection) || null,
    youth: model.jeunesse === true,
    reissue: model.nouvelleEdition === 'O',
  };
}

/**
 * The page of search results the site embeds in its own `session` script: twenty announcements with
 * ISBN, planned day, publisher, collection and cover. A page without it (an error page) gives null.
 */
export function parseBnfResults(html: string): BnfResults | null {
  const json = SESSION_RE.exec(html)?.[1];
  if (!json) return null;
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  const found = (data as { NouveautesEditeursUserSession?: { lastSearch?: { livresToDetail?: { numFound?: unknown; livreModel?: unknown } } } })
    ?.NouveautesEditeursUserSession?.lastSearch?.livresToDetail;
  if (!found) return null;
  const models = Array.isArray(found.livreModel) ? (found.livreModel as BnfModel[]) : [];
  return {
    total: typeof found.numFound === 'number' ? found.numFound : 0,
    books: models.flatMap((model) => release(model) ?? []),
  };
}
