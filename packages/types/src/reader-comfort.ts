/**
 * Reading-comfort fonts bundled with the app (served from `/fonts/comfort/`). One list, so the
 * reader and the app interface offer the same faces without shipping them twice. A face is
 * fetched only when a page asks for it: nothing here is preloaded or precached.
 */
export interface ComfortFontFile {
  file: string;
  /** CSS `font-weight` descriptor: a single weight, or a range for a variable file. */
  weight: string;
  style: "normal" | "italic";
  /** CSS `unicode-range` descriptor, so a page that never uses an extended letter skips its file. */
  unicodeRange?: string;
}

export interface ComfortFont {
  id: "opendyslexic" | "atkinson-next" | "lexend" | "inter";
  /** The family name the @font-face rules declare. Distinct from any locally installed copy. */
  family: string;
  /** Value stored in `fontFamily`: the family plus a generic fallback. */
  stack: string;
  label: string;
  licence: "OFL-1.1";
  files: ComfortFontFile[];
}

const LATIN =
  "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD";
const LATIN_EXT =
  "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF";

function subsets(prefix: string, weight: string, style: "normal" | "italic"): ComfortFontFile[] {
  return [
    { file: `${prefix}-latin-${style}.woff2`, weight, style, unicodeRange: LATIN },
    { file: `${prefix}-latin-ext-${style}.woff2`, weight, style, unicodeRange: LATIN_EXT },
  ];
}

/** One file per style that carries Latin and Latin Extended letters together. */
function wholeLatin(prefix: string, weight: string, style: "normal" | "italic"): ComfortFontFile {
  return { file: `${prefix}-${weight}-${style}.woff2`, weight, style, unicodeRange: `${LATIN}, ${LATIN_EXT}` };
}

export const COMFORT_FONTS: readonly ComfortFont[] = [
  {
    id: "opendyslexic",
    family: "BoComfortOpenDyslexic",
    stack: "BoComfortOpenDyslexic, sans-serif",
    label: "OpenDyslexic",
    licence: "OFL-1.1",
    files: [
      wholeLatin("opendyslexic", "400", "normal"),
      wholeLatin("opendyslexic", "700", "normal"),
      wholeLatin("opendyslexic", "400", "italic"),
      wholeLatin("opendyslexic", "700", "italic"),
    ],
  },
  {
    id: "atkinson-next",
    family: "BoComfortAtkinsonNext",
    stack: "BoComfortAtkinsonNext, sans-serif",
    label: "Atkinson Hyperlegible Next",
    licence: "OFL-1.1",
    files: [...subsets("atkinson-next", "200 800", "normal"), ...subsets("atkinson-next", "200 800", "italic")],
  },
  {
    id: "lexend",
    family: "BoComfortLexend",
    stack: "BoComfortLexend, sans-serif",
    label: "Lexend",
    licence: "OFL-1.1",
    files: subsets("lexend", "100 900", "normal"),
  },
  {
    id: "inter",
    family: "BoComfortInter",
    stack: "BoComfortInter, sans-serif",
    label: "Inter",
    licence: "OFL-1.1",
    files: [...subsets("inter", "100 900", "normal"), ...subsets("inter", "100 900", "italic")],
  },
];

export const COMFORT_FONT_BASE_PATH = "/fonts/comfort";

export function findComfortFont(fontFamily: string | null | undefined): ComfortFont | null {
  if (!fontFamily) return null;
  const first = fontFamily
    .split(",")[0]
    ?.trim()
    .replace(/^['"]|['"]$/g, "");
  return COMFORT_FONTS.find((font) => font.family === first) ?? null;
}

export type ReadAlongHighlightStyle = "filled" | "underline" | "outline" | "bold";
/** What read-along lights: the sentence with its spoken word marked, the sentence alone, or the word alone. */
export type ReadAlongHighlightUnit = "sentence-word" | "sentence" | "word";
export const READ_ALONG_HIGHLIGHT_UNITS: readonly ReadAlongHighlightUnit[] = ["sentence-word", "sentence", "word"];
export type ReadAlongFollowPosition = "middle" | "upper";

export interface CustomReaderTheme {
  id: string;
  name: string;
  bg: string;
  fg: string;
  link: string;
  highlight: string;
}

export const READ_ALONG_RATE_MIN = 0.5;
export const READ_ALONG_RATE_MAX = 4;
export const READ_ALONG_SLEEP_MAX_MINUTES = 180;
export const READ_ALONG_OPACITY_MIN = 0.1;
export const READ_ALONG_OPACITY_MAX = 1;
export const READ_ALONG_LYRICS_SCALE_MIN = 1;
export const READ_ALONG_LYRICS_SCALE_MAX = 3;
export const MAX_LINE_CHARS_MIN = 30;
export const MAX_LINE_CHARS_MAX = 120;
export const CUSTOM_THEMES_MAX = 12;
export const CUSTOM_THEME_NAME_MAX = 40;
export const CUSTOM_THEME_ID_PATTERN = /^[a-z0-9-]{1,32}$/;
export const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/i;
export const CUSTOM_THEME_PREFIX = "custom:";

/** Read-along and focus settings. Account level: changed in the reader, they apply to every book. */
export interface EpubComfortSettings {
  readAlongRate: number;
  /** Sleep timer started with each read-along; 0 = none. */
  readAlongSleepMinutes: number;
  /** null = derived from the page theme. */
  readAlongHighlightColor: string | null;
  readAlongHighlightStyle: ReadAlongHighlightStyle;
  readAlongHighlightUnit: ReadAlongHighlightUnit;
  readAlongHighlightOpacity: number;
  readAlongFollow: ReadAlongFollowPosition;
  /** Shows a paginated book scrolled while read-along plays, so the sentence can stay centred. */
  readAlongScrolledView: boolean;
  readAlongLyrics: boolean;
  readAlongLyricsScale: number;
  bionicReading: boolean;
  readingRuler: boolean;
  lineFocus: boolean;
  /** Forces left alignment and no hyphenation over the book's own styles. */
  plainAlignment: boolean;
  /** Characters per line; null = no limit beyond the page width. */
  maxLineChars: number | null;
  customThemes: CustomReaderTheme[];
  /** Account defaults only, never on a book: what each preset changed, so turning it off gives it back. */
  comfortPresetDyslexia: ComfortPresetRecord | null;
  comfortPresetAdhd: ComfortPresetRecord | null;
}

export type ComfortPresetId = "dyslexia" | "adhd";

export type ComfortPresetValue = string | number | boolean | null;

/**
 * What one preset changed in the account defaults: per key the value it replaced and the value it
 * set, and when it was turned on relative to the other preset, so turning it off gives back exactly
 * what it took.
 */
export interface ComfortPresetRecord {
  order: number;
  keys: Record<string, { before: ComfortPresetValue; set: ComfortPresetValue }>;
}

export const COMFORT_PRESET_RECORD_KEY = {
  dyslexia: "comfortPresetDyslexia",
  adhd: "comfortPresetAdhd",
} as const satisfies Record<ComfortPresetId, string>;

export const COMFORT_PRESET_RECORD_KEYS: readonly string[] = Object.values(COMFORT_PRESET_RECORD_KEY);

/** Every setting a preset may change; a record naming any other key is refused. */
export const COMFORT_PRESET_SETTING_KEYS = [
  "fontFamily",
  "fontWeight",
  "fontStyle",
  "fontSize",
  "lineHeight",
  "letterSpacing",
  "wordSpacing",
  "paragraphSpacing",
  "justify",
  "hyphenate",
  "plainAlignment",
  "maxLineChars",
  "lineFocus",
  "bionicReading",
] as const;

export const COMFORT_PRESET_ORDER_MAX = 1_000_000;

function isPresetValue(value: unknown): boolean {
  return (
    value === null ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value)) ||
    (typeof value === "string" && value.length <= FONT_FAMILY_MAX)
  );
}

/** Shape check for a stored record; the server also checks each value against its key's own rule. */
export function isComfortPresetRecord(value: unknown): value is ComfortPresetRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { order, keys, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length > 0) return false;
  if (!Number.isInteger(order) || (order as number) < 1 || (order as number) > COMFORT_PRESET_ORDER_MAX) return false;
  if (!keys || typeof keys !== "object" || Array.isArray(keys)) return false;
  const allowed: readonly string[] = COMFORT_PRESET_SETTING_KEYS;
  return Object.entries(keys).every(([key, entry]) => {
    if (!allowed.includes(key) || !entry || typeof entry !== "object") return false;
    const fields = Object.keys(entry);
    return fields.length === 2 && "before" in entry && "set" in entry && isPresetValue(entry.before) && isPresetValue(entry.set);
  });
}

export const EPUB_COMFORT_DEFAULTS: EpubComfortSettings = {
  readAlongRate: 1,
  readAlongSleepMinutes: 0,
  readAlongHighlightColor: null,
  readAlongHighlightStyle: "filled",
  readAlongHighlightUnit: "sentence-word",
  readAlongHighlightOpacity: 0.35,
  readAlongFollow: "middle",
  readAlongScrolledView: true,
  readAlongLyrics: false,
  readAlongLyricsScale: 1.6,
  bionicReading: false,
  readingRuler: false,
  lineFocus: false,
  plainAlignment: false,
  maxLineChars: null,
  customThemes: [],
  comfortPresetDyslexia: null,
  comfortPresetAdhd: null,
};

export const EPUB_COMFORT_KEYS = Object.keys(EPUB_COMFORT_DEFAULTS) as (keyof EpubComfortSettings)[];

/**
 * A reader `fontFamily` value is written into the book's stylesheet, so only family names and
 * stacks are allowed: letters, digits, spaces, commas, quotes, dots, hyphens and the underscores
 * uploaded fonts use in their family names.
 */
export const FONT_FAMILY_MAX = 200;
export const FONT_FAMILY_PATTERN = /^[\p{L}\p{N} ,'".\-_]{1,200}$/u;

export function isSafeFontFamily(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= FONT_FAMILY_MAX && FONT_FAMILY_PATTERN.test(value);
}

/** Hex colours only: they are written into the book's stylesheet. */
export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR_PATTERN.test(value);
}

export function isCustomReaderTheme(value: unknown): value is CustomReaderTheme {
  if (!value || typeof value !== "object") return false;
  const theme = value as Record<string, unknown>;
  return (
    typeof theme.id === "string" &&
    CUSTOM_THEME_ID_PATTERN.test(theme.id) &&
    typeof theme.name === "string" &&
    theme.name.trim().length > 0 &&
    theme.name.length <= CUSTOM_THEME_NAME_MAX &&
    isHexColor(theme.bg) &&
    isHexColor(theme.fg) &&
    isHexColor(theme.link) &&
    isHexColor(theme.highlight)
  );
}
