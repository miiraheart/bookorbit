// Raw style values that skip the theme: colour literals (hex, rgb(), hsl(), oklch() ...) in classes, inline styles,
// style blocks and scripts, and one-off spacing and radius written as Tailwind arbitrary values (gap-[3px],
// rounded-[7px]). The theme folder, which defines the tokens, is the one place colours are written out.
// raw-style-baseline.json keeps today's, per file; validate-styles.mjs lets each only become rarer.

const COLOUR_FUNCTION_START = /\b(?:rgba?|hsla?|oklch|oklab|lab|lch|color-mix)\(/g
const HEX_COLOUR = /(?<![\w&/-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6})\b/g
// Short hex is only a colour inside a Tailwind arbitrary value (bg-[#fff], bg-[linear-gradient(#fff,#000)]); outside one
// it is as often an anchor or an id.
const ARBITRARY_VALUE = /\[[^\]\s]+\]/g
const SHORT_HEX = /(?<![\w&/-])#[0-9a-fA-F]{3,4}(?![\w-])/g

/** Each colour function with all of its arguments, nested ones included: oklch(from var(--primary) l c calc(h + 1)). */
function colourFunctions(source) {
  const found = []
  for (const match of source.matchAll(COLOUR_FUNCTION_START)) {
    let depth = 0
    let end = match.index + match[0].length - 1
    for (; end < source.length; end++) {
      if (source[end] === '(') depth++
      else if (source[end] === ')' && --depth === 0) break
    }
    if (depth === 0) found.push(source.slice(match.index, end + 1))
  }
  return found
}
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
    for (const value of colourFunctions(source)) add(`colour ${value.replace(/\s+/g, ' ')}`)
    for (const match of source.matchAll(HEX_COLOUR)) add(`colour ${match[0].toLowerCase()}`)
    for (const arbitrary of source.matchAll(ARBITRARY_VALUE)) {
      for (const match of arbitrary[0].matchAll(SHORT_HEX)) add(`colour ${match[0].toLowerCase()}`)
    }
  }
  for (const match of source.matchAll(ONE_OFF_SPACING)) add(`spacing ${match[0]}`)
  for (const match of source.matchAll(ONE_OFF_RADIUS)) add(`radius ${match[0]}`)
  return found
}
