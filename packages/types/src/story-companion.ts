import type { StoryGuideEntityKind } from "./story-guide-ties";

/**
 * Constellations: a book's story guide cut at where the reader is. Everything here is already cut on
 * the server; nothing past the reader's place is ever sent. Entities are named by opaque ids, never
 * by the guide's own keys, since a key can spell out a name the book keeps back.
 */

/** Why the cut is where it is. */
export const COMPANION_CUT_REASONS = [
  /** She set where she is. */
  "set-by-you",
  /** She marked the book read. */
  "marked-read",
  /** A read status brought in from another app or service. */
  "imported-read",
  /** Her reader marked the book finished. */
  "finished-on-device",
  /** She has not started the book. */
  "not-started",
  /** She is reading it, and where she is is not known yet. */
  "position-unknown",
  /** From the exact place her reader last saved: the web reader, Kobo, KOReader or the narration. */
  "reader-position",
  /** Her reader only reports a percentage, which cannot say which chapter she finished. */
  "percentage-only",
] as const;
export type CompanionCutReason = (typeof COMPANION_CUT_REASONS)[number];

/**
 * How far the guide is opened: the whole book, every section up to and including `s`, or nothing.
 * Sections follow the guide's spine indexes.
 */
export type CompanionCut =
  | { kind: "whole"; reason: CompanionCutReason }
  | { kind: "section"; s: number; reason: CompanionCutReason }
  | { kind: "none"; reason: CompanionCutReason };

export const COMPANION_STATES = [
  /** A guide is there; the cut says how much of it shows. */
  "ready",
  /** The book has a file a guide can read, and no guide yet. */
  "no-guide",
  /** A guide is being built for it. */
  "building",
  /** The server is still reading the file. */
  "preparing",
  /** Only audio files: listening is not mapped to a guide yet. */
  "audio-only",
  /** No file a guide can read. */
  "no-text",
] as const;
export type CompanionState = (typeof COMPANION_STATES)[number];

/** A section of the book. `title` is sent only for sections inside the cut. */
export interface CompanionSection {
  s: number;
  title?: string | null;
}

export interface CompanionSummary {
  s: number;
  text: string;
}

/** An entity as a list shows it. */
export interface CompanionEntitySummary {
  id: string;
  name: string;
  kind: StoryGuideEntityKind;
  /** The newest short line about it inside the cut. */
  line: string | null;
  /** How present it is inside the cut. */
  weight: number;
}

/** Somebody who mattered, with what the guide says of them by the cut. */
export interface CompanionPerson extends CompanionEntitySummary {
  profile: string | null;
}

/** `GET companion/books/:bookId/entry`: what a book's Constellations link shows, without reading the guide. */
export interface CompanionEntry {
  bookId: number;
  state: CompanionState;
  cut: CompanionCut;
  /**
   * Her reader moved far ahead of the place she last confirmed, with little reading logged since: the
   * section it points to, which opens only once she says yes. Sent as a number, never with its title.
   */
  pendingJump: CompanionJump | null;
  /** She may build or import a guide for this book. */
  canManage: boolean;
}

/** `GET companion/books/:bookId`. */
export interface CompanionBookOverview {
  bookId: number;
  /** The book's title, for the page heading. */
  title: string | null;
  /** The file whose guide is read; null without one. */
  fileId: number | null;
  state: CompanionState;
  cut: CompanionCut;
  pendingJump: CompanionJump | null;
  /** The book's language as the guide names it; null without a guide. */
  language: string | null;
  /** She may build or import a guide for this book. */
  canManage: boolean;
  /** Share of the book the guide covers, 0 to 1; null without a guide. Under 1, parts of the book are not in it. */
  coverage: number | null;
  /** The guide was carried over from another copy of the book, whose text differs from this one. */
  fromCopy: boolean;
  sections: CompanionSection[];
  /** How many entities of each kind are met inside the cut. */
  kinds: Partial<Record<StoryGuideEntityKind, number>>;
  /** What happened, chapter by chapter, inside the cut. */
  summaries: CompanionSummary[];
  /** The people most present inside the cut, most present first. */
  mattered: CompanionPerson[];
}

export const COMPANION_ENTITY_SORTS = ["weight", "name"] as const;
export type CompanionEntitySort = (typeof COMPANION_ENTITY_SORTS)[number];
export const COMPANION_PAGE_SIZE = 50;

/** `GET companion/books/:bookId/entities`. */
export interface CompanionEntityPage {
  items: CompanionEntitySummary[];
  total: number;
  /** Pass as `cursor` for the next page; null on the last. */
  nextCursor: string | null;
}

export interface CompanionTie {
  /** The tie type, read as "this entity <type> other" when `direction` is `out`, the other way round when `in`. */
  type: string;
  /** English fallback for a type the client does not know. */
  label: string;
  direction: "out" | "in";
  other: { id: string; name: string; kind: StoryGuideEntityKind };
  /** The section where the book first states it. */
  s: number;
}

/** `GET companion/books/:bookId/entities/:id`. */
export interface CompanionEntityDetail extends CompanionPerson {
  /** Every name the book has given it inside the cut, in reading order. */
  names: string[];
  /** What the guide said of it, section by section, oldest first. */
  history: CompanionSummary[];
  ties: CompanionTie[];
  /** The sections it shows up in, inside the cut. */
  appearances: number[];
}

/** A jump her reader made, as the bar asks about it: the section, and its place in the book counted from 1. */
export interface CompanionJump {
  s: number;
  number: number;
}

export const COMPANION_POSITION_MODES = ["section", "whole", "clear", "accept-jump", "refuse-jump"] as const;
export type CompanionPositionMode = (typeof COMPANION_POSITION_MODES)[number];

/** `PUT companion/position/:bookId`: set where she is, or go back to what her reading says. */
export interface CompanionPositionRequest {
  mode: CompanionPositionMode;
  /**
   * With `section`: the last section she has finished. With `accept-jump` and `refuse-jump`: the jump
   * she was shown (`pendingJump.s`); when her reader has moved since, the answer is `409`.
   */
  s?: number;
  fileId?: number;
}
