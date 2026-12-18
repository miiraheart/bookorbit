// Raw style values that skip the theme: colour literals (hex, rgb(), hsl(), oklch() ...) in classes, inline styles,
// style blocks and scripts, and one-off spacing and radius written as Tailwind arbitrary values (gap-[3px],
// rounded-[7px]). The theme folder, which defines the tokens, is the one place colours are written out.
// raw-style-baseline.json keeps today's, per file; validate-styles.mjs lets each only become rarer.

const COLOUR_FUNCTION = /\b(?:rgba?|hsla?|oklch|oklab|lab|lch|color-mix)\([^)]*\)/g
const HEX_COLOUR = /(?<![\w&/-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6})\b|(?<=\[)#[0-9a-fA-F]{3,4}(?=\])/g
const ONE_OFF_SPACING = /(?<![\w-])-?(?:p[xytrblse]?|m[xytrblse]?|gap(?:-[xy])?|space-[xy])-\[[^\]\s]+\]/g
const ONE_OFF_RADIUS = /(?<![\w-])rounded(?:-(?:[trblse]|tl|tr|bl|br|ss|se|es|ee))?-\[[^\]\s]+\]/g

/** Whether a file is where the theme's own colours are defined. */
export function isThemeFile(relativePath) {
  return relativePath.startsWith('assets/theme/')
}

/** Each raw value in a source file and how often, as `colour <value>`, `spacing <utility>` or `radius <utility>`. */
export function rawStyleValues(source, relativePath) {
  const found = {}
  const add = (key) => (found[key] = (found[key] ?? 0) + 1)
  if (!isThemeFile(relativePath)) {
    for (const match of source.matchAll(COLOUR_FUNCTION)) add(`colour ${match[0].replace(/\s+/g, ' ')}`)
    for (const match of source.matchAll(HEX_COLOUR)) add(`colour ${match[0].toLowerCase()}`)
  }
  for (const match of source.matchAll(ONE_OFF_SPACING)) add(`spacing ${match[0]}`)
  for (const match of source.matchAll(ONE_OFF_RADIUS)) add(`radius ${match[0]}`)
  return found
}
