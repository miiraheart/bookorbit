import { createHash } from 'node:crypto';
import {
  COMPANION_PAGE_SIZE,
  type CompanionEntityDetail,
  type CompanionEntityPage,
  type CompanionEntitySort,
  type CompanionEntitySummary,
  type CompanionPerson,
  type CompanionSection,
  type CompanionSummary,
  type CompanionTie,
  type StoryGuideAnchor,
  type StoryGuideEntityKind,
  type StoryGuideLine,
  type StoryGuideName,
  type StoryGuidePayloadV1,
} from '@bookorbit/types';

import { nameAt } from '../../story-guides/guide-names';

/** People the overview lists as having mattered most. */
export const MATTERED_MAX = 6;

interface CutTie {
  type: string;
  label: string;
  a: string;
  b: string;
  s: number;
}

interface CutEntry {
  id: string;
  name: string;
  kind: StoryGuideEntityKind;
  names: string[];
  lines: CompanionSummary[];
  profiles: CompanionSummary[];
  ties: CutTie[];
  appearances: Set<number>;
}

/**
 * A guide as somebody who has finished every section up to `limit` may see it: `-1` before any, and
 * `Infinity` for the whole book. Everything a route sends is read from here, never from the guide.
 */
export interface CutGuide {
  limit: number;
  language: string;
  sections: CompanionSection[];
  summaries: CompanionSummary[];
  entries: Map<string, CutEntry>;
}

/** An entity's id on the wire: the guide's key can spell out a name the book keeps back. */
export function companionEntityId(textKey: string, key: string): string {
  return createHash('sha256').update(`${textKey}\n${key}`).digest('base64url').slice(0, 22);
}

function anchorOrder(a: StoryGuideAnchor, b: StoryGuideAnchor): number {
  return a.s - b.s || ('o' in a ? a.o : Number.MAX_SAFE_INTEGER) - ('o' in b ? b.o : Number.MAX_SAFE_INTEGER);
}

interface Part {
  key: string;
  name: string;
  kind: StoryGuideEntityKind;
  names: StoryGuideName[];
  lines: StoryGuideLine[];
  profiles: StoryGuideLine[];
}

export function cutGuide(guide: StoryGuidePayloadV1, limit: number): CutGuide {
  const passed = (anchor: StoryGuideAnchor) => anchor.s <= limit;
  const owner = new Map<string, string>();
  const parts = new Map<string, Part>();

  for (const entity of guide.entities) {
    const own: Part = {
      key: entity.key,
      name: entity.name,
      kind: entity.kind,
      names: [...entity.names],
      lines: [...entity.lines],
      profiles: [...(entity.profiles ?? [])],
    };
    owner.set(entity.key, entity.key);
    parts.set(entity.key, own);
    for (const join of entity.joins) {
      const joined = passed(join.at);
      owner.set(join.key, joined ? entity.key : join.key);
      if (joined) {
        own.names.push(...join.names);
        own.lines.push(...join.lines);
        own.profiles.push(...(join.profiles ?? []));
      } else {
        parts.set(join.key, {
          key: join.key,
          name: join.name,
          kind: entity.kind,
          names: join.names,
          lines: join.lines,
          profiles: join.profiles ?? [],
        });
      }
    }
  }

  const entries = new Map<string, CutEntry>();
  const byKey = new Map<string, CutEntry>();
  for (const part of parts.values()) {
    const names = part.names
      .filter((name) => passed(name.at))
      .sort((a, b) => anchorOrder(a.at, b.at))
      .map((name) => name.text);
    const name = nameAt(part, names);
    if (name === null) continue;
    const said = (lines: StoryGuideLine[]) =>
      lines
        .filter((line) => passed(line.through))
        .sort((a, b) => a.through.s - b.through.s)
        .map((line) => ({ s: line.through.s, text: line.text }));
    const entry: CutEntry = {
      id: companionEntityId(guide.textKey, part.key),
      name,
      kind: part.kind,
      names: [...new Set(names)],
      lines: said(part.lines),
      profiles: said(part.profiles),
      ties: [],
      appearances: new Set(),
    };
    for (const at of part.names.filter((n) => passed(n.at))) entry.appearances.add(at.at.s);
    for (const said of [...entry.lines, ...entry.profiles]) entry.appearances.add(said.s);
    entries.set(entry.id, entry);
    byKey.set(part.key, entry);
  }

  for (const tie of guide.ties) {
    if (!passed(tie.at)) continue;
    const a = byKey.get(owner.get(tie.a) ?? '');
    const b = byKey.get(owner.get(tie.b) ?? '');
    if (!a || !b || a === b) continue;
    const cut: CutTie = { type: tie.type, label: tie.label, a: a.id, b: b.id, s: tie.at.s };
    a.ties.push(cut);
    b.ties.push(cut);
    for (const quote of tie.quotes.filter(passed)) {
      a.appearances.add(quote.s);
      b.appearances.add(quote.s);
    }
  }

  return {
    limit,
    language: guide.language,
    sections: guide.sections.map((section) => (section.s <= limit ? { s: section.s, title: section.title } : { s: section.s })),
    summaries: (guide.summaries ?? []).filter((summary) => passed(summary.through)).map((summary) => ({ s: summary.through.s, text: summary.text })),
    entries,
  };
}

function weightOf(entry: CutEntry): number {
  return entry.lines.length + entry.ties.length;
}

function summaryOf(entry: CutEntry): CompanionEntitySummary {
  return { id: entry.id, name: entry.name, kind: entry.kind, line: entry.lines.at(-1)?.text ?? null, weight: weightOf(entry) };
}

function personOf(entry: CutEntry): CompanionPerson {
  return { ...summaryOf(entry), profile: entry.profiles.at(-1)?.text ?? null };
}

const byName = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

function compare(sort: CompanionEntitySort): (a: CompanionEntitySummary, b: CompanionEntitySummary) => number {
  const tieBreak = (a: CompanionEntitySummary, b: CompanionEntitySummary) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return sort === 'name'
    ? (a, b) => byName.compare(a.name, b.name) || tieBreak(a, b)
    : (a, b) => b.weight - a.weight || byName.compare(a.name, b.name) || tieBreak(a, b);
}

export interface GuideOverview {
  language: string;
  sections: CompanionSection[];
  kinds: Partial<Record<StoryGuideEntityKind, number>>;
  summaries: CompanionSummary[];
  mattered: CompanionPerson[];
}

export function guideOverview(cut: CutGuide): GuideOverview {
  const kinds: Partial<Record<StoryGuideEntityKind, number>> = {};
  for (const entry of cut.entries.values()) kinds[entry.kind] = (kinds[entry.kind] ?? 0) + 1;
  const mattered = [...cut.entries.values()]
    .filter((entry) => entry.kind === 'character')
    .map(personOf)
    .sort(compare('weight'))
    .slice(0, MATTERED_MAX);
  return { language: cut.language, sections: cut.sections, kinds, summaries: cut.summaries, mattered };
}

interface Cursor {
  name: string;
  weight: number;
  id: string;
}

function readCursor(cursor: string | undefined): Cursor | null {
  if (!cursor) return null;
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (!Array.isArray(value) || value.length !== 3) return null;
    const [name, weight, id] = value as unknown[];
    if (typeof name !== 'string' || typeof weight !== 'number' || typeof id !== 'string') return null;
    return { name, weight, id };
  } catch {
    return null;
  }
}

function writeCursor(item: CompanionEntitySummary): string {
  return Buffer.from(JSON.stringify([item.name, item.weight, item.id])).toString('base64url');
}

export interface EntityPageQuery {
  sort: CompanionEntitySort;
  kind?: StoryGuideEntityKind;
  cursor?: string;
  limit?: number;
}

export function entityPage(cut: CutGuide, query: EntityPageQuery): CompanionEntityPage {
  const order = compare(query.sort);
  const all = [...cut.entries.values()]
    .filter((entry) => !query.kind || entry.kind === query.kind)
    .map(summaryOf)
    .sort(order);
  const after = readCursor(query.cursor);
  const rest = after ? all.filter((item) => order(item, { ...after, kind: item.kind, line: null }) > 0) : all;
  const limit = query.limit ?? COMPANION_PAGE_SIZE;
  const items = rest.slice(0, limit);
  return { items, total: all.length, nextCursor: rest.length > limit ? writeCursor(items.at(-1)!) : null };
}

/** One entity inside the cut; null for an id that is unknown or not met yet, which look the same. */
export function entityDetail(cut: CutGuide, id: string): CompanionEntityDetail | null {
  const entry = cut.entries.get(id);
  if (!entry) return null;
  const ties: CompanionTie[] = entry.ties
    .map((tie) => {
      const out = tie.a === entry.id;
      const other = cut.entries.get(out ? tie.b : tie.a)!;
      return {
        type: tie.type,
        label: tie.label,
        direction: out ? ('out' as const) : ('in' as const),
        other: { id: other.id, name: other.name, kind: other.kind },
        s: tie.s,
      };
    })
    .sort((a, b) => a.s - b.s || byName.compare(a.other.name, b.other.name));
  return {
    ...personOf(entry),
    names: entry.names,
    history: entry.profiles.length > 0 ? entry.profiles : entry.lines,
    ties,
    appearances: [...entry.appearances].sort((a, b) => a - b),
  };
}
