import { vi } from 'vitest';
import type { CustomReaderTheme } from '@bookorbit/types';

import type { CustomThemesService } from '../../src/modules/reader-preferences/custom-themes.service';

/** Custom page colours as an empty list: for tests of the reader defaults that do not exercise the themes table. */
export function fakeCustomThemesService() {
  return {
    list: vi.fn<(...args: unknown[]) => Promise<CustomReaderTheme[]>>(() => Promise.resolve([])),
    save: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    withinDefaultsSave: vi.fn<(...args: unknown[]) => Promise<CustomReaderTheme[]>>(() => Promise.resolve([])),
  } as unknown as CustomThemesService;
}
