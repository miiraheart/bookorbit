// Writes palette-colour-baseline.json: per source file still present, each palette utility the
// upstream release used and how often. A file the fork added is never in it.
//   node ./scripts/palette-colour-baseline.mjs [git revision of the upstream release, default v3.12.0]
import { execFileSync } from 'node:child_process'
import { readdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { installedPaletteNames, palettePattern, paletteUtilities } from './palette-colours.mjs'

const revision = process.argv[2] ?? 'v3.12.0'
const clientRoot = fileURLToPath(new URL('..', import.meta.url))
const sourceDirectory = path.join(clientRoot, 'src')
const repositoryRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: clientRoot, encoding: 'utf8' }).trim()
const pattern = palettePattern(await installedPaletteNames(clientRoot))

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = path.join(directory, entry.name)
      if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(entryPath)
      return entry.isFile() && /\.(css|ts|vue)$/.test(entry.name) && !/\.(spec|test)\.ts$/.test(entry.name) ? [entryPath] : []
    }),
  )
  return files.flat()
}

function upstreamSource(file) {
  const gitPath = path.relative(repositoryRoot, file).split(path.sep).join('/')
  try {
    return execFileSync('git', ['show', `${revision}:${gitPath}`], { cwd: repositoryRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return null
  }
}

const files = {}
for (const file of (await sourceFiles(sourceDirectory)).sort()) {
  const source = upstreamSource(file)
  if (source === null) continue
  const utilities = paletteUtilities(source, pattern)
  if (Object.keys(utilities).length === 0) continue
  files[path.relative(sourceDirectory, file).split(path.sep).join('/')] = Object.fromEntries(Object.entries(utilities).sort())
}

const why = `Palette utilities of upstream ${revision}, per file, made by palette-colour-baseline.mjs. A count only goes down; validate-styles.mjs fails on any other.`
await writeFile(path.join(clientRoot, 'scripts/palette-colour-baseline.json'), `${JSON.stringify({ why, files }, null, 2)}\n`)
console.log(
  `${Object.keys(files).length} files, ${Object.values(files).reduce((sum, utilities) => sum + Object.values(utilities).reduce((a, b) => a + b, 0), 0)} palette utilities`,
)
