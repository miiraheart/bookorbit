import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const THEME_DIR = join(process.cwd(), 'src/assets/theme')
const LAYER_ORDER = ['bo-tokens', 'bo-accents', 'bo-options', 'bo-styles']

interface ThemeImport {
  file: string
  layer: string | null
}

interface Declaration {
  file: string
  rank: number
  layer: string | null
  selector: string
  prop: string
  important: boolean
}

const mainCss = readFileSync(join(process.cwd(), 'src/assets/main.css'), 'utf8')
const imports: ThemeImport[] = [...mainCss.matchAll(/^@import '\.\/theme\/([^']+)'(?: layer\(([\w-]+)\))?;/gm)].map((m) => ({
  file: m[1]!,
  layer: m[2] ?? null,
}))

function splitTopLevel(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let current = ''
  for (const ch of text) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      parts.push(current.trim())
      current = ''
    } else current += ch
  }
  parts.push(current.trim())
  return parts
}

type Specificity = [number, number, number]
const compare = (a: Specificity, b: Specificity) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

function specificity(selector: string): Specificity {
  const total: Specificity = [0, 0, 0]
  let rest = selector
  let outerEnd = 0
  for (const match of selector.matchAll(/:(is|not|has|where)\(/g)) {
    // A function inside one already measured is counted by the recursion into that one's arguments.
    if (match.index < outerEnd) continue
    let depth = 1
    let i = match.index + match[0].length
    const start = i
    while (depth) {
      if (selector[i] === '(') depth++
      if (selector[i] === ')') depth--
      i++
    }
    outerEnd = i
    if (match[1] === 'where') continue
    const best = splitTopLevel(selector.slice(start, i - 1))
      .map(specificity)
      .sort(compare)
      .pop()!
    total[0] += best[0]
    total[1] += best[1]
    total[2] += best[2]
  }
  rest = rest.replace(/:(is|not|has|where)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, ' ')
  total[0] += (rest.match(/#[\w-]+/g) ?? []).length
  total[1] += (rest.match(/\.[\w-]+|\[[^\]]+\]|(?<!:):(?!:)[\w-]+/g) ?? []).length
  total[2] += (rest.match(/(^|[\s>+~])[a-z][\w-]*/gi) ?? []).length + (rest.match(/::[\w-]+/g) ?? []).length
  return total
}

const hasCombinator = (selector: string) => /[\s>+~]/.test(selector.replace(/\((?:[^()]|\([^()]*\))*\)/g, ''))
const subjectOf = (selector: string) => selector.split(/\s*[\s>+~]\s*(?![^(]*\))/).pop()!
/** Classes and attribute names of a selector's subject: two subjects sharing one may match one element. */
const subjectNames = (selector: string) => new Set(subjectOf(selector).match(/\.[\w-]+|\[[\w-]+/g) ?? [])
const maySameElement = (a: string, b: string) => {
  const names = subjectNames(b)
  return subjectOf(a) === subjectOf(b) || [...subjectNames(a)].some((name) => names.has(name))
}

function readDeclarations(): Declaration[] {
  const declarations: Declaration[] = []
  let rank = 0
  for (const { file, layer } of imports) {
    const style = document.createElement('style')
    style.textContent = readFileSync(join(THEME_DIR, file), 'utf8')
    document.head.appendChild(style)
    const walk = (rules: CSSRuleList) => {
      for (const rule of Array.from(rules)) {
        if (rule instanceof CSSStyleRule) {
          for (const selector of splitTopLevel(rule.selectorText)) {
            for (const prop of Array.from(rule.style)) {
              declarations.push({ file, rank, layer, selector, prop, important: rule.style.getPropertyPriority(prop) === 'important' })
            }
          }
        } else if ('cssRules' in rule) walk((rule as CSSGroupingRule).cssRules)
      }
    }
    walk(style.sheet!.cssRules)
    style.remove()
    rank++
  }
  return declarations
}

function rootMatchingBoth(a: string, b: string): boolean {
  const root = document.documentElement
  root.className = ''
  for (const attr of Array.from(root.attributes)) root.removeAttribute(attr.name)
  for (const selector of [a, b]) {
    const positive = selector.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, '')
    for (const m of positive.matchAll(/\.([\w-]+)/g)) root.classList.add(m[1]!)
    for (const m of positive.matchAll(/\[([\w-]+)(?:[~|^$*]?=['"]?([^'"\]]*)['"]?)?\]/g)) {
      if (!root.hasAttribute(m[1]!)) root.setAttribute(m[1]!, m[2] ?? '')
    }
  }
  return root.matches(a) && root.matches(b)
}

const declarations = readDeclarations()
const layered = declarations.filter((d) => d.layer)

describe('theme cascade layers', () => {
  it('imports every theme file from main.css', () => {
    const files = readdirSync(THEME_DIR, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.css'))
      .map((f) => relative(THEME_DIR, join(THEME_DIR, f)))
    expect(imports.map((i) => i.file).sort()).toEqual(files.sort())
  })

  it('stacks the layers in order', () => {
    const seen = imports.flatMap((i) => (i.layer ? [i.layer] : [])).filter((l, i, all) => all.indexOf(l) === i)
    expect(seen).toEqual(LAYER_ORDER)
  })

  it('keeps important declarations out of the layers', () => {
    expect(layered.filter((d) => d.important).map((d) => `${d.file}: ${d.selector} ${d.prop}`)).toEqual([])
  })

  it('leaves rules that paint elements unlayered, where the app css cannot start beating them', () => {
    // Only the page's colour scheme may be set in a layer; anything else paints an element.
    const painting = layered.filter((d) => !d.prop.startsWith('--') && d.prop !== 'color-scheme')
    expect(painting.map((d) => `${d.file}: ${d.selector} ${d.prop}`)).toEqual([])
  })

  it('lets no earlier layer win today by specificity where a later layer would win', () => {
    const inversions: string[] = []
    const byProp = new Map<string, Declaration[]>()
    for (const d of layered) byProp.set(d.prop, [...(byProp.get(d.prop) ?? []), d])
    for (const group of byProp.values()) {
      for (const early of group) {
        for (const late of group) {
          if (early.rank >= late.rank || compare(specificity(early.selector), specificity(late.selector)) <= 0) continue
          const together =
            hasCombinator(early.selector) || hasCombinator(late.selector)
              ? maySameElement(early.selector, late.selector)
              : rootMatchingBoth(early.selector, late.selector)
          if (together) inversions.push(`${early.prop}: ${early.file} ${early.selector} over ${late.file} ${late.selector}`)
        }
      }
    }
    expect(inversions).toEqual([])
  })

  it('lets no unlayered theme rule set a variable a layer sets on <html>', () => {
    const rootVariables = new Set(layered.filter((d) => d.prop.startsWith('--') && !hasCombinator(d.selector)).map((d) => d.prop))
    const clashes = declarations.filter((d) => !d.layer && rootVariables.has(d.prop) && !hasCombinator(d.selector))
    expect(clashes.map((d) => `${d.file}: ${d.selector} ${d.prop}`)).toEqual([])
  })
})
