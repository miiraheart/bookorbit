/** WCAG 2 contrast, for hex colours like `#1a2b3c`. */
export const AA_TEXT_CONTRAST = 4.5
/** WCAG 1.4.11: what a mark that shows the state needs against what is around it. */
export const NON_TEXT_CONTRAST = 3

function channel(value: number): number {
  const c = value / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function channels(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16)
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff]
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = channels(hex)
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

const DARK_PAGE_LUMINANCE = 0.2

/** Whether a page of this background reads as dark, whatever light or dark switch chose it. */
export function isDarkPage(bg: string): boolean {
  return relativeLuminance(bg) < DARK_PAGE_LUMINANCE
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  const [light, dark] = la > lb ? [la, lb] : [lb, la]
  return (light + 0.05) / (dark + 0.05)
}

export function meetsTextContrast(fg: string, bg: string): boolean {
  return contrastRatio(fg, bg) >= AA_TEXT_CONTRAST
}

/** The colour seen when `color` at `alpha` is laid over `base`. */
export function blend(color: string, base: string, alpha: number): string {
  const top = channels(color)
  const bottom = channels(base)
  return `#${top
    .map((c, i) =>
      Math.round(c * alpha + bottom[i]! * (1 - alpha))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}

/** An alpha as `rgba` writes it, so a check made on it is a check of what the page is given. */
export function cssAlpha(alpha: number): number {
  return Math.round(alpha * 1000) / 1000
}

export function rgba(color: string, alpha: number): string {
  const [r, g, b] = channels(color)
  return `rgba(${r}, ${g}, ${b}, ${cssAlpha(alpha)})`
}

/**
 * The strongest share of `color` up to `wanted` that still leaves the text readable on the page:
 * at least AA, or the page's own contrast when that is already lower. `painted` gives every colour
 * the text may sit on at that share (a fill stacked on another), as the page will draw them.
 */
export function readableAlpha(
  color: string,
  fg: string,
  bg: string,
  wanted: number,
  painted: (alpha: number) => string[] = (alpha) => [blend(color, bg, alpha)],
): number {
  const floor = Math.min(AA_TEXT_CONTRAST, contrastRatio(fg, bg))
  const readable = (alpha: number) => painted(alpha).every((seen) => contrastRatio(fg, seen) >= floor)
  let alpha = Math.round(wanted * 100) / 100
  while (alpha > 0 && !readable(alpha)) alpha = Math.round((alpha - 0.01) * 100) / 100
  return Math.max(0, alpha)
}

/**
 * The colour moved toward the page text colour, step by step, until it stands `floor` apart from the
 * page: a pale chosen colour stays recognisable and still shows on a light page.
 */
export function visibleOn(color: string, fg: string, bg: string, floor = NON_TEXT_CONTRAST): string {
  for (let step = 0; step <= 20; step++) {
    const candidate = step === 0 ? color : blend(fg, color, step / 20)
    if (contrastRatio(candidate, bg) >= floor) return candidate
  }
  return fg
}
