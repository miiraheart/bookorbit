import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const PROPERTIES = [
  'bg',
  'text',
  'border',
  'border-[xytrblse]',
  'outline',
  'ring',
  'ring-offset',
  'fill',
  'stroke',
  'from',
  'to',
  'via',
  'decoration',
  'divide',
  'accent',
  'caret',
  'shadow',
]

/**
 * The palette names of the Tailwind version installed (red ... taupe), read from its own theme, so a
 * palette added by a later version is checked without anyone updating a list here.
 */
export async function installedPaletteNames(clientRoot) {
  const require = createRequire(path.join(clientRoot, 'package.json'))
  const theme = await readFile(path.join(path.dirname(require.resolve('tailwindcss/package.json')), 'theme.css'), 'utf8')
  const names = new Set([...theme.matchAll(/--color-([a-z]+)-\d{2,3}\s*:/g)].map((match) => match[1]))
  if (names.size === 0) throw new Error('No palette colour found in the installed tailwindcss theme.css')
  return [...names]
}

export function palettePattern(names) {
  return new RegExp(String.raw`(?<![\w-])(?:[\w[\]=.\-/@]+:)*(?:${PROPERTIES.join('|')})-(?:${names.join('|')})-\d{2,3}\b`, 'g')
}

/** Each palette utility of a source, with how many times it appears (variants included, opacity left out). */
export function paletteUtilities(source, pattern) {
  const counts = {}
  for (const match of source.matchAll(pattern)) counts[match[0]] = (counts[match[0]] ?? 0) + 1
  return counts
}
