import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { RequestUser } from '../../common/types/request-user';
import { BookService } from '../book/book.service';
import { fakeReaderPreferencesRepository } from '../../../test/helpers/reader-preferences-repository.fake';
import { ReaderPreferencesRepository } from './reader-preferences.repository';
import { ReaderPreferencesService } from './reader-preferences.service';
import { CBX_READER_DEFAULTS, EMPTY_CONTENT_FILTER_RULES, EPUB_COMFORT_KEYS, EPUB_READER_DEFAULTS } from '@bookorbit/types';
import { fakeCustomThemesService } from '../../../test/helpers/custom-themes-service.fake';

const AT = { now: 1_800_000_000_000 };

const EPUB_BUILTIN_WITHOUT_COMFORT = Object.fromEntries(
  Object.entries(EPUB_READER_DEFAULTS).filter(([key]) => !(EPUB_COMFORT_KEYS as string[]).includes(key)),
);

function makeUser(overrides?: Partial<RequestUser>): RequestUser {
  return {
    id: 7,
    username: 'reader',
    name: 'Reader',
    email: null,
    active: true,
    isSuperuser: false,
    isDefaultPassword: false,
    tokenVersion: 1,
    settings: {},
    avatarUrl: null,
    provisioningMethod: 'local',
    permissions: [],
    ...overrides,

    contentFilters: EMPTY_CONTENT_FILTER_RULES,
  };
}

const validPdfDefaults = {
  scrollMode: 'page',
  spread: 'none',
  zoomMode: 'fit-page',
  customScale: 1,
  rotation: 0,
} as const;

const validCbxDefaults = {
  fitMode: 'fit-page',
  viewMode: 'single',
  scrollMode: 'paginated',
  direction: 'ltr',
  spreadAlignment: 'normal',
  spreadGap: 0,
  forceTwoPage: false,
  widePageSingletonMode: 'auto',
  bgColor: 'black',
} as const;

const mockBookService = {
  verifyFileAccess: vi.fn<(...args: [number, RequestUser]) => Promise<{ format: string | null }>>(),
};

describe('ReaderPreferencesService', () => {
  let service: ReaderPreferencesService;
  let fake: ReturnType<typeof fakeReaderPreferencesRepository>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockBookService.verifyFileAccess.mockResolvedValue({ format: 'pdf' });
    fake = fakeReaderPreferencesRepository(() => AT.now - 60_000);
    service = new ReaderPreferencesService(
      fake.repo as unknown as ReaderPreferencesRepository,
      mockBookService as unknown as BookService,
      fakeCustomThemesService(),
    );
  });

  it('verifies file access before loading a per-book preference', async () => {
    const user = makeUser({ id: 12 });
    fake.seedPreference(12, 42, { zoomMode: 'fit-width' });

    const result = await service.getPreference(user, 42);

    expect(mockBookService.verifyFileAccess).toHaveBeenCalledWith(42, user);
    expect(fake.repo.findPreference).toHaveBeenCalledWith(12, 42);
    expect(result).toEqual({ settings: { zoomMode: 'fit-width' } });
  });

  it('does not query preferences when file access check fails', async () => {
    const user = makeUser();
    mockBookService.verifyFileAccess.mockRejectedValueOnce(new ForbiddenException());

    await expect(service.getPreference(user, 99)).rejects.toThrow(ForbiddenException);
    expect(fake.repo.findPreference).not.toHaveBeenCalled();
  });

  it('accepts valid partial per-book settings for the inferred file format group', async () => {
    const user = makeUser({ id: 4 });
    mockBookService.verifyFileAccess.mockResolvedValueOnce({ format: 'pdf' });

    await service.upsertPreference(
      user,
      10,
      {
        zoomMode: 'custom',
        customScale: 1.4,
      },
      AT,
    );

    expect(fake.preference(4, 10)).toEqual({
      zoomMode: 'custom',
      customScale: 1.4,
    });
  });

  it('accepts new PDF layout choices and normalizes legacy wrapped mode', async () => {
    const user = makeUser({ id: 4 });

    await service.upsertPreference(
      user,
      10,
      {
        scrollMode: 'wrapped',
        spread: 'auto',
        zoomMode: 'automatic',
      },
      AT,
    );

    expect(fake.preference(4, 10)).toEqual({
      scrollMode: 'vertical',
      spread: 'auto',
      zoomMode: 'automatic',
    });
  });

  it('maps cbz file format to cbx group and validates against comics settings', async () => {
    const user = makeUser();
    mockBookService.verifyFileAccess.mockResolvedValueOnce({ format: 'cbz' });

    await service.upsertPreference(
      user,
      11,
      {
        fitMode: 'fit-page',
        direction: 'rtl',
        spreadGap: 24,
      },
      AT,
    );

    expect(fake.preference(7, 11)).toEqual({
      fitMode: 'fit-page',
      direction: 'rtl',
      spreadGap: 24,
    });
  });

  it('rejects comic spread gaps outside the supported range', async () => {
    const user = makeUser();
    mockBookService.verifyFileAccess.mockResolvedValueOnce({ format: 'cbz' });

    await expect(service.upsertPreference(user, 11, { spreadGap: 65 }, AT)).rejects.toThrow(BadRequestException);
    expect(fake.repo.savePreferenceInOrder).not.toHaveBeenCalled();
  });

  it('rejects per-book settings with unknown keys', async () => {
    const user = makeUser();

    await expect(service.upsertPreference(user, 12, { unknownSetting: true }, AT)).rejects.toThrow(BadRequestException);
    expect(fake.repo.savePreferenceInOrder).not.toHaveBeenCalled();
  });

  it('rejects per-book settings with invalid values', async () => {
    const user = makeUser();

    await expect(service.upsertPreference(user, 13, { customScale: 10 }, AT)).rejects.toThrow(BadRequestException);
    expect(fake.repo.savePreferenceInOrder).not.toHaveBeenCalled();
  });

  it('verifies file access before deleting a per-book preference', async () => {
    const user = makeUser({ id: 22 });
    fake.seedPreference(22, 77, { zoomMode: 'fit-width' });

    await service.deletePreference(user, 77, undefined, AT);

    expect(mockBookService.verifyFileAccess).toHaveBeenCalledWith(77, user);
    expect(fake.repo.savePreferenceInOrder).toHaveBeenCalledWith(22, 77, expect.any(Function));
    expect(fake.preference(22, 77)).toBeNull();
  });

  it('returns all defaults for a user', async () => {
    fake.seedDefault(55, 'pdf', validPdfDefaults);

    const result = await service.getAllDefaults(55, AT);

    expect(fake.repo.findAllDefaults).toHaveBeenCalledWith(55);
    expect(result).toEqual({ pdf: validPdfDefaults });
  });

  it('normalizes format group values when writing defaults', async () => {
    await service.upsertDefault(3, 'PDF', validPdfDefaults, AT);

    expect(fake.repo.saveDefaultInOrder).toHaveBeenCalledWith(3, 'pdf', expect.any(Function), undefined);
    expect(fake.defaultSettings(3, 'pdf')).toEqual(validPdfDefaults);
  });

  it('validates full cbx default payloads including spread settings', async () => {
    await service.upsertDefault(3, 'cbx', validCbxDefaults, AT);

    expect(fake.defaultSettings(3, 'cbx')).toEqual(validCbxDefaults);
  });

  it('fills the gapless default for cbx payloads saved before spread gaps were supported', async () => {
    const legacyCbxDefaults: Partial<typeof validCbxDefaults> = {
      ...validCbxDefaults,
    };
    delete legacyCbxDefaults.spreadGap;

    await service.upsertDefault(3, 'cbx', legacyCbxDefaults, AT);

    expect(fake.defaultSettings(3, 'cbx')).toEqual(validCbxDefaults);
    expect(fake.defaultClock(3, 'cbx').keyTimes).toHaveProperty('spreadGap', AT.now);
  });

  it('rejects default writes for invalid format groups', async () => {
    await expect(service.upsertDefault(3, 'video', validPdfDefaults, AT)).rejects.toThrow(BadRequestException);
    expect(fake.repo.saveDefaultInOrder).not.toHaveBeenCalled();
  });

  it('rejects partial payloads for defaults', async () => {
    await expect(service.upsertDefault(3, 'pdf', { zoomMode: 'fit-page' }, AT)).rejects.toThrow(BadRequestException);
    expect(fake.repo.saveDefaultInOrder).not.toHaveBeenCalled();
  });

  it('rejects cbx defaults that omit required spread settings', async () => {
    await expect(
      service.upsertDefault(
        3,
        'cbx',
        {
          fitMode: 'fit-page',
          viewMode: 'single',
          scrollMode: 'paginated',
          direction: 'ltr',
          bgColor: 'black',
        },
        AT,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(fake.repo.saveDefaultInOrder).not.toHaveBeenCalled();
  });

  it('normalizes format group values when deleting defaults', async () => {
    fake.seedDefault(9, 'audio', { playbackSpeed: 1.5, volume: 1, skipBackSeconds: 10, skipForwardSeconds: 30 });

    await service.deleteDefault(9, 'AuDiO', undefined, AT);

    expect(fake.repo.saveDefaultInOrder).toHaveBeenCalledWith(9, 'audio', expect.any(Function), undefined);
    expect(fake.defaultSettings(9, 'audio')).toBeNull();
  });

  describe('epub footerDisplayMode validation', () => {
    const validEpubDefaults = {
      themeName: 'default',
      isDark: false,
      fontFamily: null,
      fontWeight: 400,
      fontStyle: 'normal' as const,
      fontSize: 16,
      lineHeight: 1.5,
      paragraphSpacing: 0,
      letterSpacing: null,
      wordSpacing: null,
      textIndent: null,
      maxColumnCount: 2,
      gap: 0.05,
      maxInlineSize: 720,
      maxBlockSize: 1440,
      justify: true,
      hyphenate: true,
      flow: 'paginated' as const,
      overrideBookFormatting: true,
      footerDisplayMode: 0 as const,
      fixedLayoutSpread: 'auto' as const,
    };

    it('accepts valid footerDisplayMode values (0, 1, 2) in full epub defaults', async () => {
      for (const mode of [0, 1, 2] as const) {
        await service.upsertDefault(
          1,
          'epub',
          {
            ...validEpubDefaults,
            footerDisplayMode: mode,
          },
          AT,
        );
        expect(fake.defaultSettings(1, 'epub')).toEqual(expect.objectContaining({ footerDisplayMode: mode }));
      }
    });

    it('rejects invalid footerDisplayMode values in epub defaults', async () => {
      await expect(
        service.upsertDefault(
          1,
          'epub',
          {
            ...validEpubDefaults,
            footerDisplayMode: 3,
          },
          AT,
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.upsertDefault(
          1,
          'epub',
          {
            ...validEpubDefaults,
            footerDisplayMode: -1,
          },
          AT,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects a full epub default that omits the font style keys', async () => {
      const missingFontStyle = Object.fromEntries(Object.entries(validEpubDefaults).filter(([key]) => key !== 'fontWeight' && key !== 'fontStyle'));

      await expect(service.upsertDefault(1, 'epub', missingFontStyle, AT)).rejects.toThrow(BadRequestException);
    });

    it('rejects a full epub default that omits paragraph spacing', async () => {
      const missingParagraphSpacing = Object.fromEntries(Object.entries(validEpubDefaults).filter(([key]) => key !== 'paragraphSpacing'));

      await expect(service.upsertDefault(1, 'epub', missingParagraphSpacing, AT)).rejects.toThrow(BadRequestException);
    });

    it('accepts publisher typography defaults represented by null', async () => {
      await service.upsertDefault(1, 'epub', validEpubDefaults, AT);

      expect(fake.defaultSettings(1, 'epub')).toEqual(
        expect.objectContaining({
          letterSpacing: null,
          wordSpacing: null,
          textIndent: null,
        }),
      );
    });

    it.each(['letterSpacing', 'wordSpacing', 'textIndent'] as const)('rejects a full epub default that omits %s', async (field) => {
      const missingField = Object.fromEntries(Object.entries(validEpubDefaults).filter(([key]) => key !== field));

      await expect(service.upsertDefault(1, 'epub', missingField, AT)).rejects.toThrow(BadRequestException);
    });

    it('accepts a full epub default carrying a font weight and style', async () => {
      await service.upsertDefault(
        1,
        'epub',
        {
          ...validEpubDefaults,
          fontWeight: 700,
          fontStyle: 'italic',
        },
        AT,
      );

      expect(fake.defaultSettings(1, 'epub')).toEqual(expect.objectContaining({ fontWeight: 700, fontStyle: 'italic' }));
    });

    it.each([[1], [350], [1000]])('accepts the CSS font weight %s', async (weight) => {
      await service.upsertDefault(
        1,
        'epub',
        {
          ...validEpubDefaults,
          fontWeight: weight,
        },
        AT,
      );

      expect(fake.defaultSettings(1, 'epub')).toEqual(expect.objectContaining({ fontWeight: weight }));
    });

    it.each([[0], [1001], [400.5]])('rejects the unsupported font weight %s', async (weight) => {
      await expect(
        service.upsertDefault(
          1,
          'epub',
          {
            ...validEpubDefaults,
            fontWeight: weight,
          },
          AT,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects an unsupported font style', async () => {
      await expect(
        service.upsertDefault(
          1,
          'epub',
          {
            ...validEpubDefaults,
            fontStyle: 'oblique',
          },
          AT,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('accepts partial epub per-book settings with a font weight and style', async () => {
      const user = makeUser();
      mockBookService.verifyFileAccess.mockResolvedValueOnce({
        format: 'epub',
      });

      await service.upsertPreference(
        user,
        26,
        {
          fontWeight: 300,
          fontStyle: 'italic',
        },
        AT,
      );

      expect(fake.preference(7, 26)).toEqual({
        fontWeight: 300,
        fontStyle: 'italic',
      });
    });

    it.each([[0], [0.8], [2]])('accepts paragraph spacing %s em', async (paragraphSpacing) => {
      const user = makeUser();
      mockBookService.verifyFileAccess.mockResolvedValueOnce({
        format: 'epub',
      });

      await service.upsertPreference(user, 27, { paragraphSpacing }, AT);

      expect(fake.preference(7, 27)).toEqual({
        paragraphSpacing,
      });
    });

    it.each([[-0.1], [2.1]])('rejects paragraph spacing %s em', async (paragraphSpacing) => {
      const user = makeUser();
      mockBookService.verifyFileAccess.mockResolvedValueOnce({
        format: 'epub',
      });

      await expect(service.upsertPreference(user, 27, { paragraphSpacing }, AT)).rejects.toThrow(BadRequestException);
    });

    it('accepts explicit zero and null typography overrides in partial epub settings', async () => {
      const user = makeUser();
      mockBookService.verifyFileAccess.mockResolvedValueOnce({
        format: 'epub',
      });

      await service.upsertPreference(
        user,
        28,
        {
          letterSpacing: 0,
          wordSpacing: null,
          textIndent: 0,
        },
        AT,
      );

      expect(fake.preference(7, 28)).toEqual({
        letterSpacing: 0,
        wordSpacing: null,
        textIndent: 0,
      });
    });

    it.each([
      ['letterSpacing', -0.01],
      ['letterSpacing', 0.21],
      ['wordSpacing', -0.01],
      ['wordSpacing', 0.51],
      ['textIndent', -0.01],
      ['textIndent', 4.01],
    ])('rejects out-of-range typography setting %s=%s', async (field, value) => {
      const user = makeUser();
      mockBookService.verifyFileAccess.mockResolvedValueOnce({
        format: 'epub',
      });

      await expect(service.upsertPreference(user, 29, { [field]: value }, AT)).rejects.toThrow(BadRequestException);
    });

    it('accepts partial epub per-book settings with footerDisplayMode', async () => {
      const user = makeUser();
      mockBookService.verifyFileAccess.mockResolvedValueOnce({
        format: 'epub',
      });

      await service.upsertPreference(user, 20, { footerDisplayMode: 1 }, AT);

      expect(fake.preference(7, 20)).toEqual({
        footerDisplayMode: 1,
      });
    });

    it('accepts the page choice mark on partial epub per-book settings', async () => {
      const user = makeUser();
      mockBookService.verifyFileAccess.mockResolvedValueOnce({ format: 'epub' });

      const kept = await service.patchPreference(user, 23, { set: { isDark: false, pageChosen: true } }, AT);

      expect(fake.preference(7, 23)).toEqual({ isDark: false, pageChosen: true });
      expect(kept).toEqual({ isDark: false, pageChosen: true });
    });

    it('rejects a page choice mark that is not true', async () => {
      const user = makeUser();
      mockBookService.verifyFileAccess.mockResolvedValueOnce({ format: 'epub' });

      await expect(service.patchPreference(user, 23, { set: { pageChosen: false } }, AT)).rejects.toThrow(
        /Invalid epub reader settings at "pageChosen"/,
      );
      expect(fake.repo.savePreferenceInOrder).not.toHaveBeenCalled();
    });

    it('accepts partial epub per-book settings with fixedLayoutSpread', async () => {
      const user = makeUser();
      mockBookService.verifyFileAccess.mockResolvedValueOnce({
        format: 'epub',
      });

      await service.upsertPreference(user, 22, { fixedLayoutSpread: 'none' }, AT);

      expect(fake.preference(7, 22)).toEqual({
        fixedLayoutSpread: 'none',
      });
    });

    it('accepts the minimum epub font size', async () => {
      const user = makeUser();
      mockBookService.verifyFileAccess.mockResolvedValueOnce({
        format: 'epub',
      });

      await service.upsertPreference(user, 24, { fontSize: 6 }, AT);

      expect(fake.preference(7, 24)).toEqual({
        fontSize: 6,
      });
    });

    it('rejects epub font sizes below the minimum', async () => {
      const user = makeUser();
      mockBookService.verifyFileAccess.mockResolvedValueOnce({
        format: 'epub',
      });

      await expect(service.upsertPreference(user, 25, { fontSize: 5 }, AT)).rejects.toThrow(BadRequestException);
      expect(fake.repo.savePreferenceInOrder).not.toHaveBeenCalled();
    });

    it('rejects partial epub per-book settings with invalid footerDisplayMode', async () => {
      const user = makeUser();
      mockBookService.verifyFileAccess.mockResolvedValueOnce({
        format: 'epub',
      });

      await expect(service.upsertPreference(user, 21, { footerDisplayMode: 5 }, AT)).rejects.toThrow(BadRequestException);
      expect(fake.repo.savePreferenceInOrder).not.toHaveBeenCalled();
    });

    it('rejects partial epub per-book settings with invalid fixedLayoutSpread', async () => {
      const user = makeUser();
      mockBookService.verifyFileAccess.mockResolvedValueOnce({
        format: 'epub',
      });

      await expect(service.upsertPreference(user, 23, { fixedLayoutSpread: 'two-page' }, AT)).rejects.toThrow(BadRequestException);
      expect(fake.repo.savePreferenceInOrder).not.toHaveBeenCalled();
    });

    it('requires footerDisplayMode when saving full epub defaults', async () => {
      const withoutFooterMode = { ...validEpubDefaults };
      delete (withoutFooterMode as Record<string, unknown>).footerDisplayMode;

      await expect(service.upsertDefault(1, 'epub', withoutFooterMode, AT)).rejects.toThrow(BadRequestException);
    });

    it('requires fixedLayoutSpread when saving full epub defaults', async () => {
      const withoutSpread = { ...validEpubDefaults };
      delete (withoutSpread as Record<string, unknown>).fixedLayoutSpread;

      await expect(service.upsertDefault(1, 'epub', withoutSpread, AT)).rejects.toThrow(BadRequestException);
    });
  });
  describe('patch routes', () => {
    describe('patchDefault', () => {
      it('writes only the keys the caller sent, with the built-in defaults underneath', async () => {
        const kept = await service.patchDefault(9, 'epub', { set: { themeName: 'sepia', isDark: true } }, AT);

        expect(fake.defaultSettings(9, 'epub')).toEqual({ ...EPUB_BUILTIN_WITHOUT_COMFORT, themeName: 'sepia', isDark: true });
        expect(Object.keys(fake.defaultClock(9, 'epub').keyTimes).sort()).toEqual(['isDark', 'themeName']);
        expect(kept).toEqual(fake.defaultSettings(9, 'epub'));
      });

      it('leaves every untouched key out of the patch, so the stored row keeps its own value', async () => {
        fake.seedDefault(9, 'epub', { ...EPUB_BUILTIN_WITHOUT_COMFORT, fontSize: 20, maxInlineSize: 900 });

        await service.patchDefault(9, 'epub', { set: { lineHeight: 1.8 } }, AT);

        expect(fake.defaultSettings(9, 'epub')).toEqual({ ...EPUB_BUILTIN_WITHOUT_COMFORT, fontSize: 20, maxInlineSize: 900, lineHeight: 1.8 });
        expect(Object.keys(fake.defaultClock(9, 'epub').keyTimes)).toEqual(['lineHeight']);
      });

      it('does not inject spreadGap into a cbx patch that never mentioned it', async () => {
        await service.patchDefault(9, 'cbx', { set: { bgColor: 'white' } }, AT);

        expect(fake.defaultSettings(9, 'cbx')).toEqual({ ...CBX_READER_DEFAULTS, bgColor: 'white' });
        expect(Object.keys(fake.defaultClock(9, 'cbx').keyTimes)).toEqual(['bgColor']);
      });

      it('rejects an unknown key', async () => {
        await expect(service.patchDefault(9, 'epub', { set: { nope: true } }, AT)).rejects.toThrow(/Invalid epub reader settings/);
        expect(fake.repo.saveDefaultInOrder).not.toHaveBeenCalled();
      });

      it('rejects an out-of-range value', async () => {
        await expect(service.patchDefault(9, 'epub', { set: { fontSize: 99 } }, AT)).rejects.toThrow(/Invalid epub reader settings at "fontSize"/);
        expect(fake.repo.saveDefaultInOrder).not.toHaveBeenCalled();
      });

      it('rejects an unknown format group', async () => {
        await expect(service.patchDefault(9, 'comics', { set: { bgColor: 'white' } }, AT)).rejects.toThrow(/Invalid format group/);
        expect(fake.repo.saveDefaultInOrder).not.toHaveBeenCalled();
      });

      it.each([[undefined], [{}]])('rejects an empty body (%s)', async (set) => {
        await expect(service.patchDefault(9, 'epub', { set: set as Record<string, unknown> | undefined }, AT)).rejects.toThrow(BadRequestException);
        expect(fake.repo.saveDefaultInOrder).not.toHaveBeenCalled();
      });
    });

    describe('patchPreference', () => {
      beforeEach(() => {
        mockBookService.verifyFileAccess.mockResolvedValue({ format: 'epub' });
      });

      it('resolves the format group from the file and writes the sent keys', async () => {
        const user = makeUser({ id: 31 });

        await service.patchPreference(user, 77, { set: { themeName: 'sepia' } }, AT);

        expect(mockBookService.verifyFileAccess).toHaveBeenCalledWith(77, user);
        expect(fake.preference(31, 77)).toEqual({ themeName: 'sepia' });
      });

      it('keeps a pin whose value equals the built-in default', async () => {
        await service.patchPreference(makeUser(), 77, { set: { lineHeight: 1.5 } }, AT);

        expect(fake.preference(7, 77)).toEqual({ lineHeight: 1.5 });
      });

      it('keeps an explicit null apart from an absent key', async () => {
        await service.patchPreference(makeUser(), 77, { set: { fontFamily: null } }, AT);

        expect(fake.preference(7, 77)).toEqual({ fontFamily: null });
      });

      it('accepts an unset-only body', async () => {
        fake.seedPreference(7, 77, { themeName: 'sepia', isDark: true, fontSize: 20 });

        await service.patchPreference(makeUser(), 77, { unset: ['themeName', 'isDark'] }, AT);

        expect(fake.preference(7, 77)).toEqual({ fontSize: 20 });
        expect(fake.preferenceClock(7, 77).keyTimes).toEqual(expect.objectContaining({ themeName: AT.now, isDark: AT.now }));
      });

      it('collapses duplicate unset keys', async () => {
        await service.patchPreference(makeUser(), 77, { unset: ['isDark', 'isDark'] }, AT);

        expect(fake.preference(7, 77)).toBeNull();
        expect(Object.keys(fake.preferenceClock(7, 77).keyTimes)).toEqual(['isDark']);
      });

      it('collapses duplicate unset keys before matching them to their change times', async () => {
        await expect(
          service.patchPreference(makeUser(), 77, { unset: ['isDark', 'isDark'], times: { isDark: AT.now - 1000 } }, AT),
        ).resolves.toBeNull();

        expect(fake.preferenceClock(7, 77).keyTimes).toEqual({ isDark: AT.now - 1000 });
      });

      it('rejects an unset key that is not part of the group schema', async () => {
        await expect(service.patchPreference(makeUser(), 77, { unset: ['bgColor'] }, AT)).rejects.toThrow(/key in "unset": bgColor/);
        expect(fake.repo.savePreferenceInOrder).not.toHaveBeenCalled();
      });

      it('rejects a key that appears in both set and unset', async () => {
        await expect(service.patchPreference(makeUser(), 77, { set: { isDark: true }, unset: ['isDark'] }, AT)).rejects.toThrow(
          /sets and unsets the same key: isDark/,
        );
        expect(fake.repo.savePreferenceInOrder).not.toHaveBeenCalled();
      });

      it.each([
        [undefined, undefined],
        [{}, []],
        [{}, undefined],
      ])('rejects an empty body (%s, %s)', async (set, unset) => {
        await expect(
          service.patchPreference(makeUser(), 77, { set: set as Record<string, unknown> | undefined, unset: unset as string[] | undefined }, AT),
        ).rejects.toThrow(BadRequestException);
        expect(fake.repo.savePreferenceInOrder).not.toHaveBeenCalled();
      });

      it('rejects an unknown key', async () => {
        await expect(service.patchPreference(makeUser(), 77, { set: { nope: 1 } }, AT)).rejects.toThrow(/Invalid epub reader settings/);
        expect(fake.repo.savePreferenceInOrder).not.toHaveBeenCalled();
      });

      it('rejects an out-of-range value', async () => {
        await expect(service.patchPreference(makeUser(), 77, { set: { fontSize: 2 } }, AT)).rejects.toThrow(
          /Invalid epub reader settings at "fontSize"/,
        );
        expect(fake.repo.savePreferenceInOrder).not.toHaveBeenCalled();
      });

      it('does not inject spreadGap into a cbx per-book patch', async () => {
        mockBookService.verifyFileAccess.mockResolvedValueOnce({ format: 'cbz' });

        await service.patchPreference(makeUser(), 77, { set: { direction: 'rtl' } }, AT);

        expect(fake.preference(7, 77)).toEqual({ direction: 'rtl' });
      });

      it('writes nothing when file access fails', async () => {
        mockBookService.verifyFileAccess.mockRejectedValueOnce(new ForbiddenException());

        await expect(service.patchPreference(makeUser(), 77, { set: { isDark: true } }, AT)).rejects.toThrow(ForbiddenException);
        expect(fake.repo.savePreferenceInOrder).not.toHaveBeenCalled();
      });

      it.each([
        ['a key without a time', { set: { isDark: true, themeName: 'sepia' }, times: { isDark: AT.now } }],
        ['a time that is not a whole number', { set: { isDark: true }, times: { isDark: 1.5 } }],
        ['a time for a key that was not changed', { set: { isDark: true }, times: { isDark: AT.now, lineHeight: AT.now } }],
      ])('rejects change times with %s', async (_label, change) => {
        await expect(service.patchPreference(makeUser(), 77, change, AT)).rejects.toThrow(/"times" must give one positive whole number/);
        expect(fake.repo.savePreferenceInOrder).not.toHaveBeenCalled();
      });
    });

    describe('upsertPreference key picking', () => {
      it('does not inject spreadGap into a cbx per-book PUT', async () => {
        mockBookService.verifyFileAccess.mockResolvedValueOnce({ format: 'cbz' });

        await service.upsertPreference(makeUser(), 41, { direction: 'rtl' }, AT);

        expect(fake.preference(7, 41)).toEqual({ direction: 'rtl' });
      });
    });
  });
});
