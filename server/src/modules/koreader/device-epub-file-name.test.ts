import { deviceEpubFileName } from './device-epub-file-name';

const FAT_RESERVED = /[\\/:*?"<>|]/;
const hasControlCharacter = (value: string) => Array.from(value).some((char) => char.charCodeAt(0) < 32);

describe('deviceEpubFileName', () => {
  it('names the file by title, first author and id', () => {
    expect(deviceEpubFileName(42, 'Piranesi', ['Susanna Clarke', 'Someone Else'])).toBe('Piranesi - Susanna Clarke (42).epub');
  });

  it('removes FAT reserved characters and every run of dots CrossInk would reject', () => {
    const name = deviceEpubFileName(7, 'Boulevard... ossements: a "tale" <of> 2/3 | why?*\t\n', ['J.R.R. Tolkien']);

    expect(name).not.toMatch(FAT_RESERVED);
    expect(hasControlCharacter(name)).toBe(false);
    expect(name).not.toContain('..');
    expect(name.endsWith(' (7).epub')).toBe(true);
    expect(name).toContain('J.R.R. Tolkien');
  });

  it('stays under the 150-byte device limit for long multibyte titles, without a trailing dot or space', () => {
    const name = deviceEpubFileName(123456, `${'Ça n’arrive qu’à moi '.repeat(12)}...`, ['Éric']);

    expect(Buffer.byteLength(name, 'utf8')).toBeLessThanOrEqual(150);
    expect(name).toMatch(/[^ .] \(123456\)\.epub$/);
  });

  it('turns braces into parentheses, so CrossInk never reads part of the name as a template token', () => {
    const name = deviceEpubFileName(8, 'The {title_enc} Affair {id}', ['{author}']);

    expect(name).toBe('The (title_enc) Affair (id) - (author) (8).epub');
    expect(name).not.toMatch(/[{}]/);
  });

  it('falls back to a placeholder when the title has nothing usable', () => {
    expect(deviceEpubFileName(5, '...', [])).toBe('_ (5).epub');
    expect(deviceEpubFileName(5, '', [' '])).toBe('_ (5).epub');
  });
});
