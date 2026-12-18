import {
  CUSTOM_THEME_ID_PATTERN,
  CUSTOM_THEME_NAME_MAX,
  CUSTOM_THEMES_MAX,
  HEX_COLOR_PATTERN,
  MAX_LINE_CHARS_MAX,
  MAX_LINE_CHARS_MIN,
  READ_ALONG_HIGHLIGHT_UNITS,
  READ_ALONG_LYRICS_SCALE_MAX,
  READ_ALONG_LYRICS_SCALE_MIN,
  READ_ALONG_OPACITY_MAX,
  READ_ALONG_OPACITY_MIN,
  READ_ALONG_RATE_MAX,
  READ_ALONG_RATE_MIN,
  READ_ALONG_SLEEP_MAX_MINUTES,
  type ReadAlongHighlightUnit,
} from '@bookorbit/types';
import { z } from 'zod';

const hexColor = z.string().regex(HEX_COLOR_PATTERN);

/** A custom page colour without its id: what one theme of the custom themes save carries. */
export const customThemeContentSchema = z
  .object({
    name: z.string().trim().min(1).max(CUSTOM_THEME_NAME_MAX),
    bg: hexColor,
    fg: hexColor,
    link: hexColor,
    highlight: hexColor,
  })
  .strict();

const customTheme = customThemeContentSchema.extend({ id: z.string().regex(CUSTOM_THEME_ID_PATTERN) }).strict();

/**
 * Optional, not defaulted, like cbx `autoAdvance`: clients that predate these keys still send a
 * full epub object without them, and a default would pin every key on each per-book delta.
 */
export const EPUB_COMFORT_SCHEMA_SHAPE = {
  readAlongRate: z.number().min(READ_ALONG_RATE_MIN).max(READ_ALONG_RATE_MAX).optional(),
  readAlongSleepMinutes: z.number().int().min(0).max(READ_ALONG_SLEEP_MAX_MINUTES).optional(),
  readAlongHighlightColor: hexColor.nullable().optional(),
  readAlongHighlightStyle: z.enum(['filled', 'underline', 'outline', 'bold']).optional(),
  readAlongHighlightUnit: z.enum(READ_ALONG_HIGHLIGHT_UNITS as [ReadAlongHighlightUnit, ...ReadAlongHighlightUnit[]]).optional(),
  readAlongHighlightOpacity: z.number().min(READ_ALONG_OPACITY_MIN).max(READ_ALONG_OPACITY_MAX).optional(),
  readAlongFollow: z.enum(['middle', 'upper']).optional(),
  readAlongScrolledView: z.boolean().optional(),
  readAlongLyrics: z.boolean().optional(),
  readAlongLyricsScale: z.number().min(READ_ALONG_LYRICS_SCALE_MIN).max(READ_ALONG_LYRICS_SCALE_MAX).optional(),
  bionicReading: z.boolean().optional(),
  readingRuler: z.boolean().optional(),
  lineFocus: z.boolean().optional(),
  plainAlignment: z.boolean().optional(),
  maxLineChars: z.number().int().min(MAX_LINE_CHARS_MIN).max(MAX_LINE_CHARS_MAX).nullable().optional(),
  customThemes: z
    .array(customTheme)
    .max(CUSTOM_THEMES_MAX)
    .refine((themes) => new Set(themes.map((theme) => theme.id)).size === themes.length, { message: 'Custom theme ids must be unique' })
    .optional(),
};
