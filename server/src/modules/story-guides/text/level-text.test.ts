import { createHash } from 'node:crypto';
import { join } from 'node:path';

import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

import golden from '../test-fixtures/boule-de-suif.level-profile.json';
import { extractLevelText, levelSectionText, profileText } from './level-text';

const FIXTURE = join(__dirname, '..', 'test-fixtures', 'boule-de-suif.epub');

function digest(tokens: Map<string, number>): string {
  const lines = [...tokens].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([token, count]) => `${token}\t${count}`);
  return createHash('sha256').update(lines.join('\n')).digest('hex');
}

describe('Level text, against book-level.py', () => {
  it('profiles a French book exactly as the script does, but for the head titles it does not read', async () => {
    const { profile, sections, failedSections } = await extractLevelText(FIXTURE);

    expect({ sections, failedSections }).toEqual({ sections: 7, failedSections: 0 });
    expect({ words: profile.words, distinct: profile.tokens.size, sentenceWords: profile.sentenceWords, sentences: profile.sentences }).toEqual({
      words: golden.words,
      distinct: golden.distinct,
      sentenceWords: golden.sentenceWords,
      sentences: golden.sentences,
    });
    expect(digest(profile.tokens)).toBe(golden.tokensSha256);
    expect(Object.values(golden.headTitleTokens).reduce((sum, count) => sum + count, 0)).toBe(10);
  }, 60_000);
});

describe('levelSectionText', () => {
  const body = (html: string) => new JSDOM(`<html><head><title>Titre</title></head><body>${html}</body></html>`).window.document;

  it('puts a space at each of Python’s block tags and none at the others, leaving out script, style and the head', () => {
    const text = levelSectionText(body('<p>vers<br/>suivant</p><p>un<em>mot</em></p><dd>a</dd><dt>b</dt><script>x()</script><style>p{}</style>'));
    expect(profileText(text).tokens).toEqual(
      new Map([
        ['vers', 1],
        ['suivant', 1],
        ['unmot', 1],
        ['ab', 1],
      ]),
    );
  });

  it('walks a deeply nested section without running out of stack', () => {
    let node: { nodeType: number; nodeValue: string | null; localName?: string; childNodes: unknown[] } = {
      nodeType: 3,
      nodeValue: 'profond',
      childNodes: [],
    };
    for (let depth = 0; depth < 200_000; depth++) node = { nodeType: 1, nodeValue: null, localName: 'span', childNodes: [node] };
    expect(levelSectionText({ body: node as never }).trim()).toBe('profond');
  });
});
