import { openAsBlob } from 'fs';

import { BOOK_TEXT_LIMITS, type BookTextLimits } from './book-text-limits';
import { FOLIATE_DIR, installFoliateGlobals, openBook } from './foliate-book-text';

/**
 * The text the reading level measurer reads, built the way `book-level.py` builds it so the levels match
 * (measurer version 1): every spine section, joined by a new line, normalised to NFC once, with a space at
 * each tag of Python's block list and none at the others; script and style left out. The head is not read
 * (Python counted each file's title there), and files outside the spine are not read: the two listed
 * differences. The reader index (`rawSectionText`) is not touched.
 */
const WORD = /[A-Za-zÀ-ÖØ-öø-ÿŒœÆæ]+(?:[’'][A-Za-zÀ-ÖØ-öø-ÿŒœÆæ]+)*/gu;
const ELISION = /^(?:l|d|j|n|s|c|m|t|qu|jusqu|lorsqu|puisqu|quoiqu)[’']/iu;
const SENTENCE_END = /[.!?…]+/u;
/** The characters Python's `str.split()` splits on (`str.isspace`), which differ from JS's `\s`. */
const PYTHON_SPACE = new Set([
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x85, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007,
  0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
]);

/** How many pieces Python's `text.split()` gives, without building them. */
function pythonWordCount(text: string): number {
  let count = 0;
  let inWord = false;
  for (const char of text) {
    const space = PYTHON_SPACE.has(char.codePointAt(0)!);
    if (!space && !inWord) count++;
    inWord = !space;
  }
  return count;
}

/** Python's BLOCK tags: each one, opening or closing, stands for a space. */
const PYTHON_BLOCKS = new Set([
  'p',
  'div',
  'br',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'tr',
  'td',
  'th',
  'section',
  'article',
  'blockquote',
  'hr',
  'table',
  'ul',
  'ol',
  'body',
  'head',
  'html',
  'title',
]);
const SKIPPED = new Set(['script', 'style']);
const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const CDATA_SECTION_NODE = 4;

/** What a book's text gives the measure: its words with their counts, case kept, and sentence lengths. */
export interface LevelProfile {
  words: number;
  /** Each token as written (case kept), and how many times it occurs. */
  tokens: Map<string, number>;
  sentenceWords: number;
  sentences: number;
}

/** The word tokens of a text, each stripped of its leading elisions (l’, qu’, jusqu’…), as Python does. */
export function rawTokens(text: string): string[] {
  const tokens: string[] = [];
  for (const match of text.matchAll(WORD)) {
    let word = match[0];
    for (let elision = ELISION.exec(word); elision; elision = ELISION.exec(word)) word = word.slice(elision[0].length);
    if (word) tokens.push(word);
  }
  return tokens;
}

export function profileText(text: string): LevelProfile {
  const tokens = new Map<string, number>();
  const raw = rawTokens(text);
  for (const token of raw) tokens.set(token, (tokens.get(token) ?? 0) + 1);
  let sentenceWords = 0;
  let sentences = 0;
  for (const sentence of text.split(SENTENCE_END)) {
    if (pythonWordCount(sentence) <= 1) continue;
    const length = rawTokens(sentence).length;
    if (length === 0) continue;
    sentenceWords += length;
    sentences++;
  }
  return { words: raw.length, tokens, sentenceWords, sentences };
}

interface NodeLike {
  nodeType: number;
  nodeValue: string | null;
  localName?: string;
  childNodes: ArrayLike<NodeLike>;
}

/** A section's body text with Python's block spaces; iterative, so a deeply nested book cannot overflow the stack. */
export function levelSectionText(doc: { body: NodeLike | null }): string {
  if (!doc.body) return '';
  const parts: string[] = [];
  const stack: (NodeLike | 'close')[] = [doc.body];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node === 'close') {
      parts.push(' ');
      continue;
    }
    if (node.nodeType === TEXT_NODE || node.nodeType === CDATA_SECTION_NODE) {
      parts.push(node.nodeValue ?? '');
      continue;
    }
    if (node.nodeType !== ELEMENT_NODE) continue;
    const name = (node.localName ?? '').toLowerCase();
    if (SKIPPED.has(name)) continue;
    const block = PYTHON_BLOCKS.has(name);
    if (block) {
      parts.push(' ');
      stack.push('close');
    }
    for (let index = node.childNodes.length - 1; index >= 0; index--) stack.push(node.childNodes[index]!);
  }
  return parts.join('');
}

/** Sections that could not be read, out of all: the measure refuses a book with too much of it unread. */
export interface LevelText {
  profile: LevelProfile;
  sections: number;
  failedSections: number;
}

/** Opens a book with foliate and profiles its text. Runs inside a text worker; only the profile leaves it. */
export async function extractLevelText(
  filePath: string,
  foliateDir: string = FOLIATE_DIR,
  limits: BookTextLimits = BOOK_TEXT_LIMITS,
): Promise<LevelText> {
  installFoliateGlobals();
  const { book } = await openBook(await openAsBlob(filePath), foliateDir, limits);
  const texts: string[] = [];
  let failedSections = 0;
  for (const section of book.sections) {
    try {
      const doc = section.createDocument ? await section.createDocument() : null;
      texts.push(doc ? levelSectionText(doc as unknown as { body: NodeLike | null }) : '');
    } catch {
      failedSections++;
    }
  }
  return { profile: profileText(texts.join('\n').normalize('NFC')), sections: book.sections.length, failedSections };
}
