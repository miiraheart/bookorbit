import {
  COMFORT_PRESET_ORDER_MAX,
  COMFORT_PRESET_SETTING_KEYS,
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

const customTheme = z
  .object({
    id: z.string().regex(CUSTOM_THEME_ID_PATTERN),
    name: z.string().trim().min(1).max(CUSTOM_THEME_NAME_MAX),
    bg: hexColor,
    fg: hexColor,
    link: hexColor,
    highlight: hexColor,
  })
  .strict();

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

function required(schema: z.ZodType): z.ZodType {
  return schema instanceof z.ZodOptional ? (schema.unwrap() as z.ZodType) : schema;
}

/** Each value a preset recorded must pass its own key's rule, since turning the preset off writes it back. */
export function comfortPresetRecordSchema(fields: Record<string, z.ZodType>) {
  const keys = Object.fromEntries(
    COMFORT_PRESET_SETTING_KEYS.map((key) => {
      const value = required(fields[key]!);
      return [key, z.object({ before: value, set: value }).strict().optional()];
    }),
  );
  return z
    .object({ order: z.number().int().min(1).max(COMFORT_PRESET_ORDER_MAX), keys: z.object(keys).strict() })
    .strict()
    .nullable()
    .optional();
}
