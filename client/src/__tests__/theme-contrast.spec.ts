import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { oklchToHex } from '@/lib/css-color'
import { contrastRatio } from '@/features/reader/comfort/lib/contrast'

const tokens = readFileSync(join(process.cwd(), 'src/assets/theme/tokens.css'), 'utf8')
const rootStart = tokens.indexOf(':root {')
const lightBlock = tokens.slice(rootStart, tokens.indexOf('\n}', rootStart))

function lightToken(name: string): string {
  const match = new RegExp(`--${name}:\\s*([^;]+);`).exec(lightBlock)
  if (!match?.[1]) throw new Error(`token --${name} not found`)
  return match[1].trim()
}

function oklchParts(value: string): [string, string, string] {
  const match = /^oklch\(\s*(\S+)\s+(\S+)\s+(\S+)\s*\)$/.exec(value)
  if (!match) throw new Error(`not an oklch value: ${value}`)
  return [match[1]!, match[2]!, match[3]!]
}

describe('light theme destructive text', () => {
  it('reads at 4.5:1 or better on cards for every surface tint', () => {
    const [dl, dc, dh] = oklchParts(lightToken('destructive')).map(Number) as [number, number, number]
    const [cardL] = oklchParts(lightToken('card'))
    const destructive = oklchToHex(dl, dc, dh)
    const tintChroma = Number(lightToken('tint-c'))

    for (let hue = 0; hue < 360; hue += 5) {
      const card = oklchToHex(Number(cardL), tintChroma, hue)
      expect(contrastRatio(destructive, card), `card hue ${hue}`).toBeGreaterThanOrEqual(4.5)
    }
  })
})
