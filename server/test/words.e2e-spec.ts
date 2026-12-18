import { randomUUID } from 'crypto';

import type { AnkiNotesPage, Word, WordSession } from '@bookorbit/types';

import { createEpubFixture } from './e2e/reader-state-isolation/reader-state-isolation-fixture-builder';
import {
  authHeader,
  closeReaderStateIsolationE2EContext,
  createLibraryWithFolder,
  createReaderStateIsolationE2EContext,
  createUserAndLogin,
  grantLibraryAccess,
  locateBookByAbsolutePath,
  triggerAndWaitForLibraryScan,
  type LocatedBookFile,
  type ReaderStateIsolationE2EContext,
  type TestUserSession,
} from './e2e/reader-state-isolation/reader-state-isolation-harness';

type InjectMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

describe('Words (e2e)', { timeout: 120_000 }, () => {
  let ctx!: ReaderStateIsolationE2EContext;
  let book!: LocatedBookFile;
  let owner!: TestUserSession;
  let peer!: TestUserSession;
  let outsider!: TestUserSession;

  beforeAll(async () => {
    ctx = await createReaderStateIsolationE2EContext();
    const library = await createLibraryWithFolder(ctx, { name: `words-${randomUUID()}` });
    const path = await createEpubFixture(library.folderPath, 'words.epub', { title: `Words ${randomUUID()}`, uid: `urn:uuid:${randomUUID()}` });
    await triggerAndWaitForLibraryScan(ctx, library.libraryId);
    book = await locateBookByAbsolutePath(ctx, path);
    owner = await createUserAndLogin(ctx);
    peer = await createUserAndLogin(ctx);
    outsider = await createUserAndLogin(ctx);
    await grantLibraryAccess(ctx, owner.userId, library.libraryId, 'viewer');
    await grantLibraryAccess(ctx, peer.userId, library.libraryId, 'viewer');
  }, 120_000);

  afterAll(async () => {
    if (ctx) await closeReaderStateIsolationE2EContext(ctx);
  });

  function call(user: TestUserSession, method: InjectMethod, url: string, payload?: Record<string, unknown>) {
    return ctx.app.inject({ method, url: `/api/v1${url}`, headers: authHeader(user.accessToken), ...(payload !== undefined && { payload }) });
  }

  async function highlight(user: TestUserSession): Promise<number> {
    const res = await call(user, 'POST', `/books/${book.bookId}/annotations`, {
      cfi: 'epubcfi(/6/2!/4/2/1:0)',
      text: 'chuchotait',
      color: '#C084FC',
      style: 'highlight',
      note: 'chuchoter: whispered',
      bookFileId: book.bookFileId,
    });
    expect(res.statusCode, res.body).toBe(201);
    return (res.json() as { id: number }).id;
  }

  function saveBody(annotationId: number | null) {
    return {
      lemma: 'chuchoter',
      pos: 'v',
      translations: ['whispered'],
      surface: 'chuchotait',
      sentence: 'Elle chuchotait des mots.',
      bookId: book.bookId,
      bookFileId: book.bookFileId,
      cfi: 'epubcfi(/6/2!/4/2/1:0)',
      annotationId,
    };
  }

  it("keeps a reader's words, lessons and highlights to that reader", async () => {
    const lesson = (await call(owner, 'POST', '/words/sessions', { title: 'Cours 1' })).json() as WordSession;
    const annotationId = await highlight(owner);
    const saved = await call(owner, 'POST', '/words', saveBody(annotationId));
    expect(saved.statusCode, saved.body).toBe(201);
    const word = saved.json() as Word;
    expect(word.occurrences[0]).toMatchObject({ sessionId: lesson.id, annotationId, bookId: book.bookId });

    const again = (await call(owner, 'POST', '/words', { ...saveBody(null), surface: 'chuchote', translations: ['murmured'] })).json() as Word;
    expect(again.id).toBe(word.id);
    expect(again.translations).toEqual(['whispered', 'murmured']);
    expect(again.occurrences).toHaveLength(2);

    expect((await call(peer, 'GET', `/words/${word.id}`)).statusCode).toBe(404);
    expect((await call(peer, 'PATCH', `/words/${word.id}`, { status: 'known' })).statusCode).toBe(404);
    expect((await call(peer, 'DELETE', `/words/${word.id}`)).statusCode).toBe(404);
    expect((await call(peer, 'PATCH', `/words/sessions/${lesson.id}`, { end: true })).statusCode).toBe(404);
    expect((await call(peer, 'DELETE', `/words/occurrences/${word.occurrences[0]!.id}`)).statusCode).toBe(404);
    expect(((await call(peer, 'GET', '/words')).json() as { total: number }).total).toBe(0);
    // Another reader's highlight reads as missing, never as someone else's.
    expect((await call(peer, 'POST', '/words', saveBody(annotationId))).statusCode).toBe(404);

    const lemmas = (await call(owner, 'GET', `/words/lemmas?bookId=${book.bookId}`)).json() as { lemma: string; forms: string[] }[];
    expect(lemmas[0]).toMatchObject({ lemma: 'chuchoter' });
    expect(lemmas[0]!.forms).toEqual(expect.arrayContaining(['chuchotait', 'chuchote']));

    const bySession = (await call(owner, 'GET', `/words?sessionId=${lesson.id}`)).json() as { items: Word[] };
    expect(bySession.items.map((w) => w.id)).toEqual([word.id]);
  });

  it('keeps one lesson open per reader, even when two starts arrive at once, and a lesson ends once', async () => {
    const [a, b] = await Promise.all([
      call(owner, 'POST', '/words/sessions', { title: 'A' }),
      call(owner, 'POST', '/words/sessions', { title: 'B' }),
    ]);
    expect([a.statusCode, b.statusCode]).toEqual([201, 201]);
    const sessions = (await call(owner, 'GET', '/words/sessions')).json() as WordSession[];
    expect(sessions.filter((session) => session.endedAt === null)).toHaveLength(1);
    const open = sessions.find((session) => session.endedAt === null)!;
    const ended = (await call(owner, 'PATCH', `/words/sessions/${open.id}`, { end: true })).json() as WordSession;
    const endedAgain = (await call(owner, 'PATCH', `/words/sessions/${open.id}`, { end: true })).json() as WordSession;
    expect(endedAgain.endedAt).toBe(ended.endedAt);
  });

  it('refuses a book the reader cannot open', async () => {
    expect((await call(outsider, 'POST', '/words', saveBody(null))).statusCode).toBe(404);
    expect((await call(outsider, 'GET', `/words/lemmas?bookId=${book.bookId}`)).statusCode).toBe(404);
  });

  it('exports CSV, lists the books words were saved in, and removes the highlight with the word', async () => {
    const list = (await call(owner, 'GET', '/words')).json() as { items: Word[] };
    const word = list.items[0]!;
    expect(word.occurrenceCount).toBeGreaterThanOrEqual(word.occurrences.length);
    const csv = await call(owner, 'GET', '/words/export.csv?scope=all');
    expect(csv.statusCode).toBe(200);
    expect(csv.body).toContain('"chuchoter"');
    expect((await call(owner, 'GET', '/words/export.csv?scope=book')).statusCode).toBe(404);
    const apkg = await call(owner, 'GET', `/words/export.apkg?scope=book&id=${book.bookId}&deck=Mes%20mots`);
    expect(apkg.statusCode, apkg.body.slice(0, 200)).toBe(200);
    expect(apkg.rawPayload.subarray(0, 2).toString()).toBe('PK');
    const page = (await call(owner, 'GET', `/words/anki/notes?scope=book&id=${book.bookId}`)).json() as AnkiNotesPage;
    expect(page.nextPage).toBeNull();
    const note = page.notes.find((n) => n.wordId === word.id)!;
    expect(note.unchanged).toBe(false);
    expect((await call(owner, 'POST', '/words/anki/synced', { wordId: word.id, noteId: 1700000000001, hash: note.hash })).statusCode).toBe(204);
    const again = (await call(owner, 'GET', `/words/anki/notes?ids=${word.id}`)).json() as AnkiNotesPage;
    expect(again.notes[0]!.unchanged).toBe(true);
    expect((await call(peer, 'POST', '/words/anki/synced', { wordId: word.id, noteId: 1, hash: note.hash })).statusCode).toBe(404);
    expect((await call(peer, 'GET', `/words/anki/notes?ids=${word.id}`)).statusCode).toBe(404);
    expect((await call(owner, 'GET', '/words/anki/notes')).statusCode).toBe(400);
    const books = (await call(owner, 'GET', '/words/books')).json() as { bookId: number; wordCount: number }[];
    expect(books).toContainEqual(expect.objectContaining({ bookId: book.bookId }));
    expect((await call(peer, 'GET', '/words/books')).json()).toEqual([]);

    const annotationId = word.occurrences.find((o) => o.annotationId !== null)!.annotationId!;
    expect((await call(owner, 'DELETE', `/words/${word.id}`)).statusCode).toBe(204);
    const annotations = (await call(owner, 'GET', `/books/${book.bookId}/annotations`)).json() as { id: number }[];
    expect(annotations.map((a) => a.id)).not.toContain(annotationId);
  });
});
