import { drizzle } from 'drizzle-orm/node-postgres';

import { WorkMatchRepository } from './work-match.repository';

function makeRepo() {
  const query = vi.fn().mockResolvedValue({ rows: [] });
  return { repo: new WorkMatchRepository(drizzle({ query } as never) as never), query };
}

const probe = {
  isbn13s: ['9781473570801'],
  isbn10s: ['1473570808'],
  providerIds: new Map([['goodreadsId' as const, ['60811826']]]),
  surnames: ['harpman'],
};

describe('WorkMatchRepository', () => {
  it('probes ISBN, provider and surname keys among present books', async () => {
    const { repo, query } = makeRepo();
    await repo.findCandidates(probe, null);

    const [statement, params] = query.mock.calls[0]!;
    expect(statement.text).toContain('"book_metadata"."isbn13" in');
    expect(statement.text).toContain('"book_metadata"."isbn10" in');
    expect(statement.text).toContain('"book_metadata"."goodreads_id" in');
    expect(statement.text).toContain(
      'public.bookorbit_unaccent("authors"."name") ~* (\'\\m\' || public.bookorbit_unaccent(probe.surname) || \'\\M\')',
    );
    expect(params).toEqual(expect.arrayContaining(['9781473570801', '1473570808', '60811826', 'harpman', 'present']));
    expect(statement.text).not.toContain('"books"."library_id" in');
  });

  it('reads each key through its own lookup, and at most 200 books per surname', async () => {
    const { repo, query } = makeRepo();
    await repo.findCandidates(probe, null);

    const [statement, params] = query.mock.calls[0]!;
    expect(statement.text.match(/ UNION /g)).toHaveLength(3);
    expect(statement.text).not.toMatch(/ILIKE/i);
    expect(statement.text).toMatch(/LIMIT \$\d+/);
    expect(params).toContain(200);
  });

  it('probes no surname too short for the trigram index, so a Li or a Wu matches only by ISBN or provider id', async () => {
    const { repo, query } = makeRepo();
    await repo.findCandidates({ ...probe, surnames: ['li', 'wu', 'liu'] }, null);
    expect(query.mock.calls[0]![1]).toContain('liu');
    expect(query.mock.calls[0]![1]).not.toContain('li');

    await repo.findCandidates({ isbn13s: [], isbn10s: [], providerIds: new Map(), surnames: ['ng'] }, null);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('probes a title typed with no author by its words on the unaccent trigram index, at most 50 books per title', async () => {
    const { repo, query } = makeRepo();
    await repo.findCandidates({ isbn13s: [], isbn10s: [], providerIds: new Map(), surnames: [], titles: ['Because%We%Are%Bad%'] }, null);

    const [statement, params] = query.mock.calls[0]!;
    expect(statement.text).toContain('public.bookorbit_unaccent("book_metadata"."title") ILIKE public.bookorbit_unaccent(probe.pattern)');
    expect(statement.text).toMatch(/LIMIT \$\d+/);
    expect(params).toEqual(expect.arrayContaining(['Because%We%Are%Bad%', 50]));
  });

  it('scopes to the viewer libraries and content filters', async () => {
    const { repo, query } = makeRepo();
    await repo.findCandidates(probe, {
      libraryIds: [14, 16],
      contentFilters: { includeTagIds: [], excludeTagIds: [3], includeGenreIds: [], excludeGenreIds: [] },
    });

    const [statement, params] = query.mock.calls[0]!;
    expect(statement.text).toContain('"books"."library_id" in');
    expect(statement.text).toContain('not exists');
    expect(params).toEqual(expect.arrayContaining([14, 16, 3]));
  });

  it('runs nothing for a viewer who reaches no library, or a probe with no keys', async () => {
    const { repo, query } = makeRepo();
    expect(await repo.findCandidates(probe, { libraryIds: [] })).toEqual([]);
    expect(await repo.findCandidates({ isbn13s: [], isbn10s: [], providerIds: new Map(), surnames: [] }, null)).toEqual([]);
    expect(await repo.findBooks([], null)).toEqual([]);
    expect(await repo.findLinkMembers([], null)).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });

  it('reads link group members by group', async () => {
    const { repo, query } = makeRepo();
    await repo.findLinkMembers([5], null);
    expect(query.mock.calls[0]![0].text).toContain('"book_links"."group_id" in');
  });
});
