import { readFileSync } from 'fs';
import { join } from 'path';
import { Open } from 'unzipper';

import { extractBookText } from '../story-guides/text/foliate-book-text';
import { storySections } from '../story-guides/text/story-sections';
import { finishedAt, spineIndexOfCfi } from './reached';

const FIXTURES = join(process.cwd(), 'src/modules/story-guides/test-fixtures');

function plain(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ');
}

describe('reached', () => {
  it("reads a CFI's spine index as the guide's section number, on the fixture epub", async () => {
    const path = join(FIXTURES, 'a-study-in-scarlet.epub');
    const book = await extractBookText(path);
    const story = storySections(book);
    expect(story.length).toBeGreaterThan(5);

    const zip = await Open.buffer(readFileSync(path));
    const read = async (name: string) => (await zip.files.find((file) => file.path === name)!.buffer()).toString('utf8');
    const container = await read('META-INF/container.xml');
    const opfPath = /full-path="([^"]+)"/.exec(container)![1];
    const opf = await read(opfPath);
    const base = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
    const hrefs = new Map([...opf.matchAll(/<item\b[^>]*>/g)].map((tag) => [/\bid="([^"]+)"/.exec(tag[0])![1], /\bhref="([^"]+)"/.exec(tag[0])![1]]));
    const spine = [...opf.matchAll(/<itemref\b[^>]*idref="([^"]+)"/g)].map((match) => base + hrefs.get(match[1])!);

    for (const section of story) {
      const step = (section.s + 1) * 2;
      expect(spineIndexOfCfi(`epubcfi(/6/${step}[x]!/4/2/1:0)`)).toBe(section.s);
      const words = plain(book.sections[section.s].text).trim().split(' ').slice(10, 16).join(' ');
      expect(plain(await read(decodeURIComponent(spine[section.s])))).toContain(words);
    }
  });

  it('counts the sections finished before a place, and back matter as the last story section', () => {
    const story = [3, 4, 6, 9];
    expect(finishedAt(3, story)).toBe(-1);
    expect(finishedAt(4, story)).toBe(3);
    expect(finishedAt(5, story)).toBe(4);
    expect(finishedAt(9, story)).toBe(6);
    expect(finishedAt(12, story)).toBe(9);
    expect(finishedAt(1, story)).toBe(-1);
  });

  it('reads nothing from a CFI it cannot place', () => {
    expect(spineIndexOfCfi('nonsense')).toBeNull();
    expect(spineIndexOfCfi('epubcfi(/6/3!/4/2)')).toBeNull();
  });
});
