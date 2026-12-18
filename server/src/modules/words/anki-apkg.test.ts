import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { TextWriter, Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js';

import { ANKI_COLLECTION_VERSION, ankiChecksum, writeApkg, type ApkgModel } from './anki-apkg';

const MODEL: ApkgModel = {
  id: 1797011000001,
  name: 'BookOrbit Word',
  fields: ['Id', 'Word', 'Meaning'],
  sortField: 'Word',
  css: '.card{}',
  templates: [{ name: 'Meaning', questionFormat: '{{Word}}', answerFormat: '{{FrontSide}}<hr>{{Meaning}}' }],
};

async function open(bytes: Buffer) {
  const zip = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false });
  const entries = await zip.getEntries();
  const named = new Map(entries.map((entry) => [entry.filename, entry]));
  const collection = await named.get('collection.anki2')!.getData!(new Uint8ArrayWriter());
  const media = JSON.parse(await named.get('media')!.getData!(new TextWriter())) as Record<string, string>;
  const files = new Map<string, Uint8Array>();
  for (const [key] of Object.entries(media)) files.set(key, await named.get(key)!.getData!(new Uint8ArrayWriter()));
  await zip.close();
  const path = join(await mkdtemp(join(tmpdir(), 'apkg-')), 'collection.anki2');
  await writeFile(path, collection);
  return { db: new DatabaseSync(path, { readOnly: true }), media, files, names: [...named.keys()] };
}

describe('apkg writer', () => {
  it('writes a collection Anki reads: schema version, deck, note type, notes, cards and media', async () => {
    const bytes = await writeApkg({
      deck: { id: 1797011000002, name: 'Mes mots' },
      model: MODEL,
      notes: [
        { guid: 'bookorbit-word-1', fields: ['bookorbit-word-1', 'chuchoter', 'to whisper'], tags: ['bookorbit', 'learning'] },
        { guid: 'bookorbit-word-2', fields: ['bookorbit-word-2', 'maison', 'house'], tags: ['bookorbit', 'new'] },
      ],
      media: [{ name: 'bookorbit-word-1.mp3', bytes: Buffer.from('mp3 bytes') }],
    });
    expect(bytes.subarray(0, 2).toString()).toBe('PK');
    const { db, media, files, names } = await open(bytes);

    const col = db.prepare('select ver, models, decks, dconf from col').get() as { ver: number; models: string; decks: string; dconf: string };
    expect(col.ver).toBe(ANKI_COLLECTION_VERSION);
    expect(ANKI_COLLECTION_VERSION).toBe(11);
    const models = JSON.parse(col.models) as Record<
      string,
      { name: string; flds: { name: string }[]; tmpls: { qfmt: string }[]; sortf: number; did: number }
    >;
    expect(models[String(MODEL.id)]).toMatchObject({ name: 'BookOrbit Word', sortf: 1, did: 1797011000002 });
    expect(models[String(MODEL.id)]!.flds.map((f) => f.name)).toEqual(['Id', 'Word', 'Meaning']);
    expect(models[String(MODEL.id)]!.tmpls[0]!.qfmt).toBe('{{Word}}');
    const decks = JSON.parse(col.decks) as Record<string, { name: string }>;
    expect(decks['1797011000002']!.name).toBe('Mes mots');
    expect(decks['1']).toBeDefined();
    expect(JSON.parse(col.dconf)['1']).toBeDefined();

    const notes = db.prepare('select id, guid, mid, flds, sfld, csum, tags from notes order by id').all() as {
      guid: string;
      mid: number;
      flds: string;
      sfld: string;
      csum: number;
      tags: string;
    }[];
    expect(notes.map((n) => n.guid)).toEqual(['bookorbit-word-1', 'bookorbit-word-2']);
    expect(notes[0]).toMatchObject({
      mid: MODEL.id,
      flds: 'bookorbit-word-1\x1fchuchoter\x1fto whisper',
      sfld: 'chuchoter',
      tags: ' bookorbit learning ',
    });
    expect(notes[0]!.csum).toBe(ankiChecksum('bookorbit-word-1'));

    const cards = db.prepare('select nid, did, ord, type, queue from cards').all() as { did: number; ord: number; type: number; queue: number }[];
    expect(cards).toHaveLength(2);
    expect(cards.every((c) => c.did === 1797011000002 && c.ord === 0 && c.type === 0 && c.queue === 0)).toBe(true);

    expect(media).toEqual({ '0': 'bookorbit-word-1.mp3' });
    expect(Buffer.from(files.get('0')!).toString()).toBe('mp3 bytes');
    expect(names).toEqual(expect.arrayContaining(['collection.anki2', 'media', '0']));
    db.close();
  });

  it('keeps a note id stable across exports, so importing again updates instead of duplicating', async () => {
    const one = await open(
      await writeApkg({ deck: { id: 5, name: 'D' }, model: MODEL, notes: [{ guid: 'g', fields: ['g', 'a', 'b'], tags: [] }], media: [] }),
    );
    const two = await open(
      await writeApkg({ deck: { id: 5, name: 'D' }, model: MODEL, notes: [{ guid: 'g', fields: ['g', 'a', 'c'], tags: [] }], media: [] }),
    );
    const id = (db: DatabaseSync) => (db.prepare('select guid from notes').get() as { guid: string }).guid;
    expect(id(one.db)).toBe(id(two.db));
    expect(one.media).toEqual({});
    one.db.close();
    two.db.close();
  });

  it('refuses a note whose field count does not match its note type', async () => {
    await expect(
      writeApkg({ deck: { id: 5, name: 'D' }, model: MODEL, notes: [{ guid: 'g', fields: ['only one'], tags: [] }], media: [] }),
    ).rejects.toThrow();
  });
});
