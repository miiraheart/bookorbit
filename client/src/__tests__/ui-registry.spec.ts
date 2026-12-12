import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const CLIENT = process.cwd()

function vueFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return vueFiles(path)
    return entry.name.endsWith('.vue') ? [relative(CLIENT, path).split('\\').join('/')] : []
  })
}

/**
 * Fork rule: a page is built from the shared parts, so a new component in a feature folder is a
 * decision, not a habit. Every one is listed in ui-registry.json in the change that adds it.
 */
describe('ui registry', () => {
  const listed = (JSON.parse(readFileSync(join(CLIENT, 'ui-registry.json'), 'utf8')) as { components: string[] }).components
  const found = vueFiles(join(CLIENT, 'src/features')).sort()

  it('lists every feature component', () => {
    // Missing from the registry: first check the shared parts in AGENTS.md, then list the file.
    expect(found.filter((file) => !listed.includes(file))).toEqual([])
  })

  it('lists nothing that is gone, in order, once', () => {
    expect(listed.filter((file) => !found.includes(file))).toEqual([])
    expect(listed).toEqual([...new Set(listed)].sort())
  })
})
