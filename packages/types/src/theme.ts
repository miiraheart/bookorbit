export const RESOLVED_THEME_IDS = ["light", "dark"] as const;
export type ResolvedTheme = (typeof RESOLVED_THEME_IDS)[number];

export const THEME_IDS = [...RESOLVED_THEME_IDS, "system"] as const;
export type Theme = (typeof THEME_IDS)[number];

export const ACCENT_IDS = [
  "grey",
  "scarlet",
  "vermilion",
  "rose",
  "copper",
  "orange",
  "chartreuse",
  "marigold",
  "wasabi",
  "amber",
  "malachite",
  "yellow",
  "viridian",
  "turquoise",
  "lime",
  "green",
  "acid-green",
  "emerald",
  "teal",
  "electric-blue",
  "cyan",
  "jade",
  "ultramarine",
  "iris",
  "purple",
  "blue",
  "indigo",
  "violet",
  "amethyst",
  "fuchsia",
  "raspberry",
  "pink",
  "white",
  "rosewater",
  "salmon",
  "coral",
  "sand",
  "peach",
  "pear",
  "flax",
  "sprout",
  "butter",
  "aloe",
  "lemon",
  "foam",
  "aqua",
  "celadon",
  "sage",
  "pistachio",
  "mint",
  "seafoam",
  "baby-blue",
  "powder",
  "sea-glass",
  "bluebell",
  "cornflower",
  "thistle",
  "periwinkle",
  "wisteria",
  "lavender",
  "mauve",
  "orchid",
  "rose-quartz",
  "blush",
] as const;
export type Accent = (typeof ACCENT_IDS)[number];

/** The accent a reader may choose: a preset, or her own colour (`customAccent`). */
export const ACCENT_CHOICE_IDS = [...ACCENT_IDS, "custom"] as const;
export type AccentChoice = (typeof ACCENT_CHOICE_IDS)[number];

/**
 * A reader's own accent, as the light-mode colour in OKLCH; the dark-mode colour and the text on
 * both are derived from it. Chroma is kept inside sRGB for its hue and lightness.
 */
export interface CustomAccent {
  h: number;
  c: number;
  l: number;
}

export const CUSTOM_ACCENT_LIMITS = {
  h: { min: 0, max: 360 },
  c: { min: 0, max: 0.37 },
  l: { min: 0.3, max: 0.9 },
} as const;

export function isCustomAccent(value: unknown): value is CustomAccent {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  if (keys.length !== 3) return false;
  return (["h", "c", "l"] as const).every((key) => {
    const n = (value as Record<string, unknown>)[key];
    return typeof n === "number" && Number.isFinite(n) && n >= CUSTOM_ACCENT_LIMITS[key].min && n <= CUSTOM_ACCENT_LIMITS[key].max;
  });
}

export const RADIUS_IDS = ["sharp", "default", "rounded", "pill"] as const;
export type Radius = (typeof RADIUS_IDS)[number];

export const BACKGROUND_IDS = [
  "none",
  "dots",
  "cross",
  "millimeter",
  "blueprint",
  "brushed",
  "scanlines",
  "carbon",
  "vinyl",
  "perforated",
  "aurora",
  "horizon",
  "glow",
  "mesh",
  "elevation",
  "prism",
  "spectrum",
  "spectrum-x",
  "spectrum-plus",
  "eclipse",
] as const;
export type Background = (typeof BACKGROUND_IDS)[number];

/** Shell surface translucency, in percent. The floor keeps the sidebar and header
 *  readable over the busiest background patterns. */
export const SURFACE_OPACITY_MIN = 80;
export const SURFACE_OPACITY_MAX = 100;
export const SURFACE_OPACITY_DEFAULT = 92;

/** Top glow reach, in percent of the active style's own reach. 0 turns the glow off. */
export const GLOW_REACH_MIN = 0;
export const GLOW_REACH_MAX = 200;
export const GLOW_REACH_DEFAULT = 50;

/** The drawing under the top glow, for styles that lay one there (Nostalgia). "none" leaves the glow plain;
 *  "squares" is the grid Nostalgia first shipped with. */
export const GLOW_TEXTURE_IDS = ["galaxy", "warp", "starfield", "constellations", "star-trails", "milky-way", "squares", "none"] as const;
export type GlowTexture = (typeof GLOW_TEXTURE_IDS)[number];
export const DEFAULT_GLOW_TEXTURE: GlowTexture = "galaxy";

/** A whole visual style: surfaces, type, shell material and component accents. Independent of
 *  mode, accent, radius and background, which keep their values when the style changes. */
export const STYLE_IDS = ["bookorbit", "nostalgia", "glass"] as const;
export type Style = (typeof STYLE_IDS)[number];
export const DEFAULT_STYLE: Style = "nostalgia";

/** Neutral ground palettes. Only styles that declare a surface palette control read them. */
export const SURFACE_PALETTE_IDS = [
  // Greys, darkest first, then tinted grounds.
  "onyx",
  "carbon",
  "neutral",
  "zinc",
  "iron",
  "steel",
  "ash",
  "smoke",
  "charcoal",
  "slate",
  "midnight-blue",
  "ocean",
  "pine",
  "olive",
  "stone",
  "sepia",
  "crimson",
  "plum",
] as const;
export type SurfacePalette = (typeof SURFACE_PALETTE_IDS)[number];
export const DEFAULT_SURFACE_PALETTE: SurfacePalette = "steel";

/** Glass style: how much of the panel colour fills a panel, in percent. */
export const GLASS_PANEL_OPACITY_MIN = 20;
export const GLASS_PANEL_OPACITY_MAX = 100;
export const GLASS_PANEL_OPACITY_DEFAULT = 55;

/** Glass style: backdrop blur behind panels, in px. */
export const GLASS_PANEL_BLUR_MIN = 0;
export const GLASS_PANEL_BLUR_MAX = 32;
export const GLASS_PANEL_BLUR_DEFAULT = 16;

/** The picture behind the glass style: none, a built-in gradient, or the user's own upload ("custom"). */
/** Gradients drawn in CSS, then painted pictures shipped as images (flames to celestials), then the user's upload. */
export const WALLPAPER_IDS = [
  "none",
  "aurora",
  "lagoon",
  "dusk",
  "meadow",
  "ember",
  "nebula",
  "flames",
  "rings",
  "chroma",
  "citrus",
  "celestials",
  "custom",
] as const;
export type Wallpaper = (typeof WALLPAPER_IDS)[number];
export const DEFAULT_WALLPAPER: Wallpaper = "aurora";

/** Blur applied to the wallpaper itself, in px. */
export const WALLPAPER_BLUR_MIN = 0;
export const WALLPAPER_BLUR_MAX = 40;
export const WALLPAPER_BLUR_DEFAULT = 0;

/** Scrim in the theme's background colour over the wallpaper, in percent. */
export const WALLPAPER_DIM_MIN = 0;
export const WALLPAPER_DIM_MAX = 90;
export const WALLPAPER_DIM_DEFAULT = 35;

export interface ThemePreferences {
  theme: Theme;
  accent: AccentChoice;
  /** The reader's own accent; present when `accent` is `custom`. Optional so older clients stay valid. */
  customAccent?: CustomAccent;
  radius: Radius;
  background: Background;
  brightness: number;
  /** Optional so a client that sends it stays valid against a server that predates it. */
  surfaceOpacity?: number;
  /** Optional for the same reason; absent keeps the client's local or default style. */
  style?: Style;
  /** Optional for the same reason; absent means steel. */
  surfacePalette?: SurfacePalette;
  /** How far the accent glow reaches down the page, as a percent of the style's own reach; 0 turns it off.
   *  Optional for the same reason; absent means GLOW_REACH_DEFAULT. */
  glowReach?: number;
  /** Optional for the same reason; absent means DEFAULT_GLOW_TEXTURE. */
  glowTexture?: GlowTexture;
  /** Glass style settings. Each is optional for the same reason; absent means its default. */
  glassPanelOpacity?: number;
  glassPanelBlur?: number;
  wallpaper?: Wallpaper;
  wallpaperBlur?: number;
  wallpaperDim?: number;
  /** Solid panels and no blur, whatever the sliders say. */
  reduceTransparency?: boolean;
  /** Version of the uploaded wallpaper (its file time), so its URL changes when the picture does. 0 means none. */
  wallpaperVersion?: number;
}
