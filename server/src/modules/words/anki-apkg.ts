import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';

/** The collection schema Anki imports from an .apkg: the legacy `collection.anki2` layout, version 11. */
export const ANKI_COLLECTION_VERSION = 11;
const DEFAULT_DECK_ID = 1;
const DEFAULT_CONF_ID = 1;
const FIELD_SEPARATOR = '\x1f';

export interface ApkgModel {
  id: number;
  name: string;
  fields: readonly string[];
  sortField: string;
  css: string;
  templates: readonly { name: string; questionFormat: string; answerFormat: string }[];
}

export interface ApkgNote {
  /** Stable across exports: Anki updates a note with the same guid instead of adding it again. */
  guid: string;
  fields: readonly string[];
  tags: readonly string[];
}

export interface ApkgDeck {
  id: number;
  name: string;
}

/** Anki's note checksum: the first 8 hex digits of the SHA-1 of the first field, as a number. */
export function ankiChecksum(firstField: string): number {
  return Number.parseInt(
    createHash('sha1')
      .update(firstField.replace(/<[^>]*>/g, ''))
      .digest('hex')
      .slice(0, 8),
    16,
  );
}

const SCHEMA = `
create table col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null,
  dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null,
  dconf text not null, tags text not null);
create table notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null,
  tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null);
create table cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null,
  usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null,
  factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null,
  odid integer not null, flags integer not null, data text not null);
create table revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null, ivl integer not null,
  lastIvl integer not null, factor integer not null, time integer not null, type integer not null);
create table graves (usn integer not null, oid integer not null, type integer not null);
create index ix_notes_usn on notes (usn);
create index ix_cards_usn on cards (usn);
create index ix_revlog_usn on revlog (usn);
create index ix_cards_nid on cards (nid);
create index ix_cards_sched on cards (did, queue, due);
create index ix_revlog_cid on revlog (cid);
create index ix_notes_csum on notes (csum);
`;

function deckJson(id: number, name: string, now: number) {
  return {
    id,
    name,
    desc: '',
    mod: now,
    usn: -1,
    collapsed: false,
    browserCollapsed: false,
    dyn: 0,
    conf: DEFAULT_CONF_ID,
    extendNew: 10,
    extendRev: 50,
    newToday: [0, 0],
    revToday: [0, 0],
    lrnToday: [0, 0],
    timeToday: [0, 0],
  };
}

const DECK_CONF = {
  id: DEFAULT_CONF_ID,
  name: 'Default',
  mod: 0,
  usn: 0,
  maxTaken: 60,
  autoplay: true,
  timer: 0,
  replayq: true,
  dyn: false,
  new: { delays: [1, 10], ints: [1, 4, 7], initialFactor: 2500, order: 1, perDay: 20, bury: true, separate: true },
  rev: { perDay: 200, ease4: 1.3, fuzz: 0.05, ivlFct: 1, maxIvl: 36500, bury: true, minSpace: 1 },
  lapse: { delays: [10], mult: 0, minInt: 1, leechFails: 8, leechAction: 0 },
};

function modelJson(model: ApkgModel, deckId: number, now: number) {
  return {
    id: model.id,
    name: model.name,
    type: 0,
    mod: now,
    usn: -1,
    sortf: Math.max(0, model.fields.indexOf(model.sortField)),
    did: deckId,
    css: model.css,
    latexPre: '\\documentclass[12pt]{article}\n\\begin{document}\n',
    latexPost: '\\end{document}',
    tags: [],
    vers: [],
    req: model.templates.map((_, ord) => [ord, 'any', model.fields.map((__, index) => index)]),
    flds: model.fields.map((name, ord) => ({ name, ord, sticky: false, rtl: false, font: 'Arial', size: 20, media: [] })),
    tmpls: model.templates.map((template, ord) => ({
      name: template.name,
      ord,
      qfmt: template.questionFormat,
      afmt: template.answerFormat,
      did: null,
      bqfmt: '',
      bafmt: '',
    })),
  };
}

function fillCollection(db: DatabaseSync, deck: ApkgDeck, model: ApkgModel, notes: readonly ApkgNote[]): void {
  const now = Math.floor(Date.now() / 1000);
  const nowMs = Date.now();
  db.exec(SCHEMA);
  db.prepare('insert into col values (1, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?)').run(
    now,
    nowMs,
    nowMs,
    ANKI_COLLECTION_VERSION,
    JSON.stringify({ nextPos: notes.length + 1, curDeck: deck.id, curModel: model.id, sortType: 'noteFld', sortBackwards: false }),
    JSON.stringify({ [model.id]: modelJson(model, deck.id, now) }),
    JSON.stringify({ [DEFAULT_DECK_ID]: deckJson(DEFAULT_DECK_ID, 'Default', now), [deck.id]: deckJson(deck.id, deck.name, now) }),
    JSON.stringify({ [DEFAULT_CONF_ID]: DECK_CONF }),
    '{}',
  );
  const sortIndex = Math.max(0, model.fields.indexOf(model.sortField));
  const addNote = db.prepare("insert into notes values (?, ?, ?, ?, -1, ?, ?, ?, ?, 0, '')");
  const addCard = db.prepare("insert into cards values (?, ?, ?, ?, ?, -1, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, '')");
  db.exec('begin');
  notes.forEach((note, index) => {
    if (note.fields.length !== model.fields.length)
      throw new Error(`Note ${note.guid} has ${note.fields.length} fields, its type has ${model.fields.length}`);
    const noteId = nowMs + index;
    const tags = note.tags.length > 0 ? ` ${note.tags.join(' ')} ` : '';
    addNote.run(noteId, note.guid, model.id, now, tags, note.fields.join(FIELD_SEPARATOR), note.fields[sortIndex]!, ankiChecksum(note.fields[0]!));
    model.templates.forEach((_, ord) => addCard.run(noteId * 10 + ord, noteId, deck.id, ord, now, index + 1));
  });
  db.exec('commit');
}

/**
 * An Anki package: the collection as SQLite, a media map and the media files, zipped. Written with
 * Node's own SQLite and the zip library the server already uses, so no package is added for it.
 */
export async function writeApkg(input: {
  deck: ApkgDeck;
  model: ApkgModel;
  notes: readonly ApkgNote[];
  media: readonly { name: string; bytes: Buffer }[];
}): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'bookorbit-apkg-'));
  try {
    const path = join(dir, 'collection.anki2');
    const db = new DatabaseSync(path);
    try {
      fillCollection(db, input.deck, input.model, input.notes);
    } finally {
      db.close();
    }
    const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
    await zip.add('collection.anki2', new Uint8ArrayReader(await readFile(path)));
    await zip.add('media', new TextReader(JSON.stringify(Object.fromEntries(input.media.map((file, index) => [String(index), file.name])))));
    for (const [index, file] of input.media.entries()) await zip.add(String(index), new Uint8ArrayReader(file.bytes));
    return Buffer.from(await zip.close());
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
