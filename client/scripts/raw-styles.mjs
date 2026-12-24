// Raw style values that skip the theme: colour literals (hex, rgb(), hsl(), oklch() ...) in classes, inline styles,
// style blocks and scripts, and one-off spacing and radius written as Tailwind arbitrary values (gap-[3px],
// rounded-[7px]). The theme folder, which defines the tokens, is the one place colours are written out.
// raw-style-baseline.json keeps today's, per file; validate-styles.mjs lets each only become rarer.

// Tailwind writes a space as `_` (shadow-[0_0_0_1px_#fff]), so `_` may stand right before or after a colour.
const COLOUR_FUNCTION_START = /(?<![A-Za-z0-9-])(?:rgba?|hsla?|oklch|oklab|lab|lch|color-mix)\(/gi
const HEX_COLOUR = /(?<![A-Za-z0-9&/-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6})(?![0-9A-Za-z])/g
// Short hex is as often an anchor, an id or an issue number (#123) as a colour, so it only counts where a colour
// stands: inside a Tailwind arbitrary value (bg-[#fff]), as a whole quoted value (fill="#fff", color: '#000'), or in
// a declaration of a style block, a .css file or a style attribute.
const ARBITRARY_VALUE = /\[[^\]\s]+\]/g
const SHORT_HEX = /(?<![A-Za-z0-9&/-])#[0-9a-fA-F]{3,4}(?![0-9A-Za-z-])/g
const QUOTED_SHORT_HEX = /(?<!\b(?:href|to)=)(["'`])#[0-9a-fA-F]{3,4}\1/g
const STYLE_BLOCK = /<style\b[^>]*>([\s\S]*?)<\/style>/g
const STYLE_ATTRIBUTE = /(?<![\w:-])style="([^"]*)"/g
const DECLARATION_VALUE = /[\w-]+\s*:([^;{}]*)(?=[;}]|$)/g
const CSS_COMMENT = /\/\*[\s\S]*?\*\//g
const ONE_OFF_SPACING = /(?<![\w-])-?(?:p[xytrblse]?|m[xytrblse]?|gap(?:-[xy])?|space-[xy])-\[[^\]\s]+\]/g
const ONE_OFF_RADIUS = /(?<![\w-])rounded(?:-(?:[trblse]|tl|tr|bl|br|ss|se|es|ee))?-\[[^\]\s]+\]/g
const COLOUR_FUNCTION = /^(?:rgba?|hsla?|oklch|oklab|lab|lch|color-mix)\(/i
// A palette colour as a variable (var(--color-red-500)) is a palette colour, not a theme token.
const TOKEN = /^(?:var\(--(?!color-[a-z]+-\d)[\w-]+\)|transparent|currentcolor)$/i
const LITERAL_CHANNEL = /^-?\d*\.?\d+(?:%|deg|rad|grad|turn)?$/
const TOKEN_REFERENCE = /var\(--[\w-]+\)/g
const MIX_AMOUNT = /^(?:\d*\.?\d+|\$\{[^}]*\})%$/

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
    // An unclosed one (a colour built from pieces of a string) still counts, up to the end of its line.
    const lineEnd = source.indexOf('\n', match.index)
    const close = depth === 0 ? end + 1 : lineEnd === -1 ? source.length : lineEnd
    found.push({ value: source.slice(match.index, close), index: match.index })
  }
  return found
}

/**
 * A colour as one key however it is laid out: Prettier's `rgba(0, 0, 0, 0.1)`, `rgba(0,0,0,0.1)` and Tailwind's
 * `rgba(0,_0,_0,_0.1)` are one value.
 */
function colourKey(value) {
  return value
    .replace(/^[a-z-]+/i, (name) => name.toLowerCase())
    .replace(/(?<!--)_/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\( /g, '(')
    .replace(/ \)/g, ')')
    .replace(/ ?([,/]) ?/g, '$1')
}

/** `text` split at each `separator` that is not inside parentheses. */
function splitTopLevel(text, separator) {
  const parts = ['']
  let depth = 0
  for (const character of text) {
    if (character === '(') depth++
    else if (character === ')') depth--
    if (character === separator && depth === 0) parts.push('')
    else parts[parts.length - 1] += character
  }
  return parts.map((part) => part.trim())
}

/** Whether a colour operand is a theme token or a colour made only of them. */
function isTokenOperand(colour) {
  return TOKEN.test(colour) || (COLOUR_FUNCTION.test(colour) && colour.endsWith(')') && isTokenColour(colour))
}

/** Whether a color-mix operand, a colour and its amount (`var(--primary) 5%`, `var(--a) var(--fill)`), is all tokens. */
function isTokenMixOperand(operand) {
  return splitTopLevel(operand, ' ').every((word) => MIX_AMOUNT.test(word) || isTokenOperand(word))
}

/**
 * Whether a colour is made only of theme tokens: a color-mix of tokens (what bg-primary/5 compiles to), a relative
 * colour from one that keeps some of its channels, oklch(from var(--primary) l c h), or channels that are all tokens, hsl(var(--border)). Mix amounts,
 * alpha and the channels of a relative colour are not colours.
 */
function isTokenColour(key) {
  const name = key.slice(0, key.indexOf('('))
  const parts = splitTopLevel(key.slice(name.length + 1, -1), ',')
  if (name === 'color-mix') {
    return parts.length > 2 && parts[0].startsWith('in ') && parts.slice(1).every(isTokenMixOperand)
  }
  if (parts.length !== 1) return false
  const words = splitTopLevel(parts[0], ' ')
  if (words[0] === 'from') {
    const channels = splitTopLevel(parts[0].split('/')[0], ' ').slice(2)
    return isTokenOperand(words[1] ?? '') && !channels.every((channel) => LITERAL_CHANNEL.test(channel))
  }
  const channels = splitTopLevel(parts[0].split('/')[0], ' ')
  return channels.every((channel) => TOKEN.test(channel) && channel.startsWith('var('))
}

/** Whether a one-off spacing or radius is built only from tokens: pl-[calc(var(--sidebar-width)-var(--shell-gap))]. */
function isTokenLength(utility) {
  const value = utility.slice(utility.indexOf('[') + 1, -1)
  const rest = value.replace(TOKEN_REFERENCE, '')
  return rest !== value && !/\d/.test(rest)
}

/** The places in a source file where a colour is written: the whole of a .css file, its style blocks and attributes. */
function styleRegions(source, relativePath) {
  if (relativePath.endsWith('.css')) return [{ text: source, start: 0 }]
  const regions = []
  for (const pattern of [STYLE_BLOCK, STYLE_ATTRIBUTE]) {
    for (const match of source.matchAll(pattern)) regions.push({ text: match[1], start: match.index + match[0].indexOf(match[1]) })
  }
  return regions
}

/** Where each short hex colour starts in the source, each counted once however many rules see it. */
function shortHexPositions(source, relativePath) {
  const positions = new Set()
  for (const arbitrary of source.matchAll(ARBITRARY_VALUE)) {
    for (const match of arbitrary[0].matchAll(SHORT_HEX)) positions.add(arbitrary.index + match.index)
  }
  for (const match of source.matchAll(QUOTED_SHORT_HEX)) positions.add(match.index + 1)
  for (const region of styleRegions(source, relativePath)) {
    const text = region.text.replace(CSS_COMMENT, (comment) => ' '.repeat(comment.length))
    for (const declaration of text.matchAll(DECLARATION_VALUE)) {
      const valueStart = declaration.index + declaration[0].indexOf(':') + 1
      for (const match of declaration[1].matchAll(SHORT_HEX)) positions.add(region.start + valueStart + match.index)
    }
  }
  return positions
}

/** Whether a file is where the theme's own colours are defined. */
export function isThemeFile(relativePath) {
  return relativePath.startsWith('assets/theme/')
}

/** Each raw value in a source file and where it starts, as `colour <value>`, `spacing <utility>` or `radius <utility>`. */
export function rawStyleMatches(source, relativePath) {
  const found = []
  if (!isThemeFile(relativePath)) {
    for (const { value, index } of colourFunctions(source)) {
      const key = colourKey(value)
      if (!key.endsWith('()') && !isTokenColour(key)) found.push({ key: `colour ${key}`, index })
    }
    for (const match of source.matchAll(HEX_COLOUR)) found.push({ key: `colour ${match[0].toLowerCase()}`, index: match.index })
    for (const index of shortHexPositions(source, relativePath)) {
      const [hex] = /^#[0-9a-fA-F]+/.exec(source.slice(index))
      found.push({ key: `colour ${hex.toLowerCase()}`, index })
    }
  }
  for (const [kind, pattern] of [
    ['spacing', ONE_OFF_SPACING],
    ['radius', ONE_OFF_RADIUS],
  ]) {
    for (const match of source.matchAll(pattern)) if (!isTokenLength(match[0])) found.push({ key: `${kind} ${match[0]}`, index: match.index })
  }
  return found
}

/** Each raw value in a source file and how often. */
export function rawStyleValues(source, relativePath) {
  const found = {}
  for (const { key } of rawStyleMatches(source, relativePath)) found[key] = (found[key] ?? 0) + 1
  return found
}
