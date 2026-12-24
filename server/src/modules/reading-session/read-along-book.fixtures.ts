import { writeFile } from 'fs/promises';

import { ZipArchive } from 'archiver';

export const AUDIO_SECONDS = 1000;
export const SENTENCES = 100;
// The reader speaks the first 63 sentences slower than the rest, so a place in the text sits
// further along in the audio: the 64th sentence starts 63 percent into the one, 67.05 into the other.
const SLOW_SENTENCES = 63;
export const SLOW_SECONDS = 670.5;

/** Sentences nobody reads aloud: a foreword before the first spoken one, notes after the last. */
interface UnspokenText {
  before?: number;
  after?: number;
}

function sentenceStart(index: number): number {
  const slow = Math.min(index, SLOW_SENTENCES) * (SLOW_SECONDS / SLOW_SENTENCES);
  const fast = Math.max(0, index - SLOW_SENTENCES) * ((AUDIO_SECONDS - SLOW_SECONDS) / (SENTENCES - SLOW_SENTENCES));
  return slow + fast;
}

function epubEntries({ before = 0, after = 0 }: UnspokenText): Record<string, string> {
  const indexes = Array.from({ length: SENTENCES }, (_, index) => index);
  const written = Array.from({ length: SENTENCES + after }, (_, index) => index);
  const foreword = Array.from(
    { length: before },
    (_, index) => `<span id="f${index}">Foreword number ${String(index).padStart(2, '0')} ends.</span> `,
  );
  const spans = written.map((index) => `<span id="s${index}">Sentence number ${String(index).padStart(2, '0')} ends.</span>`).join(' ');
  const pars = indexes
    .map(
      (index) =>
        `<par id="p${index}"><text src="ch1.xhtml#s${index}"/><audio src="audio.mp3" clipBegin="${sentenceStart(index).toFixed(3)}s" clipEnd="${sentenceStart(index + 1).toFixed(3)}s"/></par>`,
    )
    .join('');
  return {
    'META-INF/container.xml': `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    'OPS/content.opf': `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>T</dc:title><dc:language>fr</dc:language><dc:identifier id="uid">x</dc:identifier></metadata><manifest><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml" media-overlay="smil1"/><item id="smil1" href="ch1.smil" media-type="application/smil+xml"/><item id="audio" href="audio.mp3" media-type="audio/mpeg"/></manifest><spine><itemref idref="ch1"/></spine></package>`,
    'OPS/ch1.xhtml': `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>1</title></head><body><p>${foreword.join('')}${spans}</p></body></html>`,
    'OPS/ch1.smil': `<?xml version="1.0"?><smil xmlns="http://www.w3.org/ns/SMIL" version="3.0"><body><seq id="seq1">${pars}</seq></body></smil>`,
    'OPS/audio.mp3': 'audio',
  };
}

/**
 * A read-along EPUB of one chapter, whose narration does not run at the pace of its text.
 */
export async function writeReadAlongEpub(path: string, unspoken: UnspokenText = {}): Promise<void> {
  const archive = new ZipArchive({ zlib: { level: 0 } });
  const chunks: Buffer[] = [];
  archive.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<void>((resolve, reject) => {
    archive.on('end', resolve);
    archive.on('error', reject);
  });
  archive.append('application/epub+zip', { name: 'mimetype' });
  for (const [name, content] of Object.entries(epubEntries(unspoken))) archive.append(content, { name });
  await archive.finalize();
  await done;
  await writeFile(path, Buffer.concat(chunks));
}
