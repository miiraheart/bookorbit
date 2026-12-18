import { mkdtemp, readdir, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';

import { clipFor, ffmpegClipArgs, MAX_PARALLEL_CUTS, WordsAudioService } from './words-audio.service';

const reader = { id: 3 } as never;
const ITEM = { textFragment: 's1', audioHref: 'audio/ch1.mp3', clipBeginSeconds: 10, clipEndSeconds: 12 };

async function setup(audioHref = 'audio/ch1.mp3') {
  const appDataPath = await mkdtemp(join(tmpdir(), 'words-audio-'));
  const epub = {
    getMediaOverlayPlaylist: vi.fn(() =>
      Promise.resolve({
        items: [
          { ...ITEM, audioHref },
          { ...ITEM, textFragment: 's2' },
        ],
      }),
    ),
    streamMediaOverlayFile: vi.fn(() => Promise.resolve({ body: Buffer.from('audio') })),
  };
  const service = new WordsAudioService({} as never, epub as never, { ffmpegPath: 'ffmpeg' } as never, { appDataPath } as never);
  let running = 0;
  let most = 0;
  const releases: (() => void)[] = [];
  const cut = vi.fn((args: string[]) => {
    running += 1;
    most = Math.max(most, running);
    return new Promise<Buffer>((resolve) =>
      releases.push(() => {
        running -= 1;
        resolve(Buffer.from(`mp3 ${args.join(' ')}`));
      }),
    );
  });
  service.runFfmpeg = cut;
  return { service, epub, cut, releases, appDataPath, most: () => most };
}

const settle = async (releases: (() => void)[]) => {
  for (let round = 0; round < 10; round++) {
    await new Promise((resolve) => setTimeout(resolve, 1));
    while (releases.length) releases.shift()!();
  }
};

beforeEach(() => vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

describe('sentence clips', () => {
  it('pads a sentence clip a little and reads an MP4 narration from a file, since ffmpeg cannot seek a pipe', () => {
    const clip = clipFor([ITEM], 'ch.xhtml#s1')!;
    expect(clip).toEqual({ audioHref: 'audio/ch1.mp3', begin: 9.85, end: 12.15 });
    expect(ffmpegClipArgs(clip, 'pipe:0')).toContain('pipe:0');
    expect(ffmpegClipArgs(clip, '/tmp/in.m4a')).toContain('/tmp/in.m4a');
  });

  it('cuts the same clip once when it is asked for twice at once, and keeps it on disk', async () => {
    const { service, cut, releases } = await setup();
    const both = Promise.all([service.sentenceClip(reader, 1, 2, 'ch.xhtml#s1'), service.sentenceClip(reader, 1, 2, 'ch.xhtml#s1')]);
    await settle(releases);
    const [a, b] = await both;
    expect(a).toEqual(b);
    expect(cut).toHaveBeenCalledTimes(1);
    expect(await service.sentenceClip(reader, 1, 2, 'ch.xhtml#s1')).toEqual(a);
    expect(cut).toHaveBeenCalledTimes(1);
  });

  it(`never runs more than ${MAX_PARALLEL_CUTS} cuts at once`, async () => {
    const { service, releases, most } = await setup();
    const all = Promise.all(['s1', 's2', 's1', 's2'].map((id, index) => service.sentenceClip(reader, index + 1, index + 10, `ch.xhtml#${id}`)));
    await settle(releases);
    await all;
    expect(most()).toBeLessThanOrEqual(MAX_PARALLEL_CUTS);
  });

  it('spools an MP4 narration to a file first and leaves no temporary file behind', async () => {
    const { service, cut, releases, appDataPath } = await setup('audio/ch1.m4a');
    const done = service.sentenceClip(reader, 1, 2, 'ch.xhtml#s1');
    await settle(releases);
    expect(await done).not.toBeNull();
    const input = cut.mock.calls[0]![0][cut.mock.calls[0]![0].indexOf('-i') + 1]!;
    expect(input).not.toBe('pipe:0');
    expect((await readdir(join(appDataPath, 'words-audio'))).filter((name) => !name.endsWith('.mp3'))).toEqual([]);
  });

  it('clears clips nobody played for a while, and keeps the rest', async () => {
    const { service, appDataPath } = await setup();
    const dir = join(appDataPath, 'words-audio');
    await service.sweepClips(new Date());
    await writeFile(join(await ensure(dir), 'old.mp3'), 'x');
    await writeFile(join(dir, 'new.mp3'), 'y');
    const longAgo = new Date(Date.now() - 200 * 24 * 60 * 60 * 1000);
    await utimes(join(dir, 'old.mp3'), longAgo, longAgo);
    expect(await service.sweepClips(new Date(Date.now() - 90 * 24 * 60 * 60 * 1000))).toBe(1);
    expect(await readdir(dir)).toEqual(['new.mp3']);
    expect((await stat(join(dir, 'new.mp3'))).isFile()).toBe(true);
  });
});

async function ensure(dir: string): Promise<string> {
  const { mkdir } = await import('node:fs/promises');
  await mkdir(dir, { recursive: true });
  return dir;
}
