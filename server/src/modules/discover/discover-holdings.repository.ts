import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

/** A Discover book and a library copy with the same title, and the keys that would prove they are one work. */
export interface OwnershipPair {
  itemKey: string;
  libraryKey: string;
  /** The shared title, lower case, series left out: what a work check asks Goodreads' autocomplete for. */
  title: string;
  /** The Discover book's first author, asked with the title for the Discover side; null when the feed named none. */
  author: string | null;
  /** The library copy's own first author, asked with the title for a copy known by its Goodreads id; null when none. */
  copyAuthor: string | null;
}

const list = (values: readonly (string | number)[]): SQL =>
  sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  );

async function rows<T>(db: Db, query: SQL): Promise<T[]> {
  const result = await db.execute(query);
  return (result as unknown as { rows: T[] }).rows;
}

/**
 * Pairs of a shown Goodreads book (filtered by `shownWhere`) and a present library copy of the same title,
 * series in brackets left out, that a work check can settle: the copy has a Goodreads id or an ISBN. A copy
 * with neither cannot be matched to an edition, so it is never paired.
 */
function pairsOf(shownWhere: SQL): SQL {
  return sql`
    with shown as (
      select i.source_id as gid, lower(regexp_replace(i.title, '\\s*\\([^()]*\\)\\s*$', '')) as t, min(e.rank) as best,
        min(i.authors ->> 0) as author
      from discover_items i join discover_entries e on e.item_id = i.id
      where i.source = 'goodreads'
      group by i.source_id, i.title
    ),
    copies as (
      select b.id as book_id, m.goodreads_id as gid, m.isbn13, lower(m.title) as t
      from books b join book_metadata m on m.book_id = b.id
      where b.status = 'present' and (m.goodreads_id is not null or m.isbn13 is not null)
    ),
    pairs as (
      select s.best, s.t, s.author, 'gr:' || s.gid as item_key, c.book_id,
        -- An ISBN names one edition exactly; a copy's Goodreads id is only found through a title search.
        case when c.isbn13 is not null then 'isbn:' || c.isbn13 else 'gr:' || c.gid end as library_key,
        case when c.isbn13 is not null and c.gid is not null then 'gr:' || c.gid end as library_other_key
      from shown s join copies c on c.t = s.t
      where c.gid is distinct from s.gid and ${shownWhere}
    )`;
}

/**
 * Which library copies are a Discover book, proven by Goodreads: the copy's Goodreads edition (or its
 * ISBN's) belongs to the same Goodreads work. A title alike proves nothing; it only picks the pairs worth
 * checking.
 */
@Injectable()
export class DiscoverHoldingsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** The pairs `pairsOf` gives whose two works are not both known yet (a miss is asked again after a while), top-ranked books first. */
  async unsettledPairs(checkedSince: Date, limit: number): Promise<OwnershipPair[]> {
    return rows<OwnershipPair>(
      this.db,
      sql`
        ${pairsOf(sql`true`)},
        known as (
          select key from discover_title_matches where work_id is not null or checked_at > ${checkedSince}
        ),
        due as (
          select item_key, library_key, min(t) as title, min(author) as author, min(best) as best from pairs
          where item_key not in (select key from known) or library_key not in (select key from known)
          group by item_key, library_key
          order by min(best), item_key, library_key
          limit ${limit}
        )
        select item_key as "itemKey", library_key as "libraryKey", title, author,
          (
            select a.name from book_metadata m
            join books b on b.id = m.book_id and b.status = 'present'
            join book_authors ba on ba.book_id = m.book_id
            join authors a on a.id = ba.author_id
            where library_key like 'gr:%' and m.goodreads_id = substr(library_key, 4)
            order by ba.display_order, m.book_id
            limit 1
          ) as "copyAuthor"
        from due
        order by best, item_key, library_key
      `,
    );
  }

  /**
   * The books still being matched, each with the library copies of its title that wait for one side's work to be
   * known. Every library is read here: the caller keeps only the copies its viewer may see. A copy with both an ISBN
   * and a Goodreads id is settled by a work known for either, as `sameWork` owns it through either.
   */
  async checking(goodreadsIds: readonly string[]): Promise<Map<string, number[]>> {
    if (goodreadsIds.length === 0) return new Map();
    const found = await rows<{ gid: string; bookId: number }>(
      this.db,
      sql`
        ${pairsOf(sql`s.gid in (${list(goodreadsIds)})`)}
        select distinct substr(item_key, 4) as gid, book_id as "bookId" from pairs p
        where not exists (select 1 from discover_title_matches d where d.key = p.item_key and d.work_id is not null)
           or not exists (
             select 1 from discover_title_matches d
             where d.key in (p.library_key, p.library_other_key) and d.work_id is not null
           )
        order by 1, 2
      `,
    );
    const pending = new Map<string, number[]>();
    for (const { gid, bookId } of found) pending.set(gid, [...(pending.get(gid) ?? []), bookId]);
    return pending;
  }

  /** Goodreads books listed by a French prize whose edition language is not checked yet: Goodreads may list a translation. */
  async uncheckedPrizeEditions(limit: number): Promise<string[]> {
    const found = await rows<{ gid: string }>(
      this.db,
      sql`
        select i.source_id as gid from discover_items i
        where i.source = 'goodreads' and i.language = 'fr' and i.edition_language is null
          and exists (select 1 from discover_entries e where e.item_id = i.id and e.shelf = 'award')
        order by i.id
        limit ${limit}
      `,
    );
    return found.map((row) => row.gid);
  }

  async saveEditionLanguage(goodreadsId: string, language: string): Promise<void> {
    await this.db.execute(sql`update discover_items set edition_language = ${language} where source = 'goodreads' and source_id = ${goodreadsId}`);
  }

  /** For each Discover book, the present library copies of its Goodreads work, by edition id or ISBN. */
  async sameWork(goodreadsIds: readonly string[]): Promise<Map<string, number[]>> {
    if (goodreadsIds.length === 0) return new Map();
    const found = await rows<{ gid: string; bookId: number }>(
      this.db,
      sql`
        select distinct item.goodreads_id as gid, b.id as "bookId"
        from discover_title_matches item
        join discover_title_matches copy on copy.work_id = item.work_id
        join book_metadata m on copy.key = 'gr:' || m.goodreads_id or copy.key = 'isbn:' || m.isbn13
        join books b on b.id = m.book_id and b.status = 'present'
        where item.work_id is not null and item.key in (${list(goodreadsIds.map((id) => `gr:${id}`))})
      `,
    );
    const owned = new Map<string, number[]>();
    for (const { gid, bookId } of found) owned.set(gid, [...(owned.get(gid) ?? []), bookId]);
    return owned;
  }

  /** The present copies linked to these books (ebook and audiobook of one work), the books themselves included. */
  async withLinked(bookIds: readonly number[]): Promise<Map<number, number[]>> {
    if (bookIds.length === 0) return new Map();
    const found = await rows<{ bookId: number; other: number }>(
      this.db,
      sql`
        select l.book_id as "bookId", o.book_id as other
        from book_links l join book_links o on o.group_id = l.group_id
        join books b on b.id = o.book_id and b.status = 'present'
        where l.book_id in (${list(bookIds)})
      `,
    );
    const linked = new Map<number, number[]>(bookIds.map((id) => [id, [id]]));
    for (const { bookId, other } of found) if (!linked.get(bookId)!.includes(other)) linked.get(bookId)!.push(other);
    return linked;
  }

  /** The file formats of each book, lower case. */
  async formats(bookIds: readonly number[]): Promise<Map<number, string[]>> {
    if (bookIds.length === 0) return new Map();
    const found = await rows<{ bookId: number; format: string }>(
      this.db,
      sql`select distinct book_id as "bookId", lower(format) as format from book_files where book_id in (${list(bookIds)}) and format is not null`,
    );
    const formats = new Map<number, string[]>();
    for (const { bookId, format } of found) formats.set(bookId, [...(formats.get(bookId) ?? []), format]);
    return formats;
  }
}
