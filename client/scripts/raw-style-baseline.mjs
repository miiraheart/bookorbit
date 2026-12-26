// Writes raw-style-baseline.json: per source file, each raw colour and one-off spacing or radius it has today and
// how often (raw-styles.mjs says what counts). validate-styles.mjs then lets each only become rarer.
//   node ./scripts/raw-style-baseline.mjs
// Run it after lowering a count. An entry it adds excuses a new raw value: a commit of the change then says why on a
// line `Ratchet: <reason>`, and a count it raises is a change of its own.
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { rawStyleValues } from './raw-styles.mjs'

const clientRoot = fileURLToPath(new URL('..', import.meta.url))
const sourceDirectory = path.join(clientRoot, 'src')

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

const files = {}
for (const file of (await sourceFiles(sourceDirectory)).sort()) {
  const relativePath = path.relative(sourceDirectory, file).split(path.sep).join('/')
  const found = rawStyleValues(await readFile(file, 'utf8'), relativePath)
  if (Object.keys(found).length) files[relativePath] = Object.fromEntries(Object.entries(found).sort())
}
const why =
  'Raw colours and one-off spacing and radius per file when the check came in, made by raw-style-baseline.mjs. A count only goes down; validate-styles.mjs fails on any other.'
await writeFile(path.join(clientRoot, 'scripts/raw-style-baseline.json'), JSON.stringify({ why, files }, null, 2) + '\n')
const total = Object.values(files).reduce((sum, values) => sum + Object.values(values).reduce((a, b) => a + b, 0), 0)
console.log(`raw-style-baseline.json: ${Object.keys(files).length} files, ${total} values`)
