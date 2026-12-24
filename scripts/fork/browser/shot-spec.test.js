// Run with: node --test scripts/fork/browser/shot-spec.test.js
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const { specProblems, shotPlan } = require('./shot-spec.js')

const page = (extra = {}) => ({ name: 'ebook-settings', path: '/settings/reader/ebook', ...extra })

test('a page is shot at 390 and 1440, light and dark, English and French', () => {
  const plan = shotPlan({ name: 'run', pages: [page()] })
  assert.strictEqual(plan.length, 8)
  assert.deepStrictEqual(
    plan.map((shot) => shot.file),
    [
      'ebook-settings-390-light-en',
      'ebook-settings-390-dark-en',
      'ebook-settings-1440-light-en',
      'ebook-settings-1440-dark-en',
      'ebook-settings-390-light-fr',
      'ebook-settings-390-dark-fr',
      'ebook-settings-1440-light-fr',
      'ebook-settings-1440-dark-fr',
    ],
  )
})

test('a page may narrow its widths, modes or languages', () => {
  const plan = shotPlan({ name: 'run', pages: [page({ widths: [390], modes: ['dark'], languages: ['fr'] })] })
  assert.deepStrictEqual(plan.map((shot) => shot.file), ['ebook-settings-390-dark-fr'])
})

test('a well formed spec has no problems', () => {
  assert.deepStrictEqual(specProblems({ name: 'run', pages: [page({ waitFor: 'select', steps: [{ scrollTo: 'select' }, { wait: 500 }, { clickText: 'Font' }] })] }), [])
})

test('a broken spec is refused, with every reason named', () => {
  const problems = specProblems({
    name: 'Run 1',
    pages: [
      { name: 'a', path: 'https://elsewhere.example/x' },
      { name: 'a', path: '/x', widths: [800], steps: [{ run: 'x' }, { wait: -1 }] },
    ],
  })
  assert.ok(problems.some((p) => p.startsWith('name:')))
  assert.ok(problems.some((p) => p.startsWith('pages[0].path')))
  assert.ok(problems.some((p) => p.includes('used twice')))
  assert.ok(problems.some((p) => p.startsWith('pages[1].widths')))
  assert.ok(problems.some((p) => p.startsWith('pages[1].steps[0]')))
  assert.ok(problems.some((p) => p.startsWith('pages[1].steps[1]')))
})

test('a name that is not text is refused, so two pages never share a file name', () => {
  const problems = specProblems({ name: 7, pages: [page({ name: 1 }), page({ name: '1' })] })
  assert.ok(problems.some((p) => p.startsWith('name:')))
  assert.ok(problems.some((p) => p.startsWith('pages[0].name')))
  assert.ok(!problems.some((p) => p.startsWith('pages[1].name')))
})

test('every committed page list is valid', () => {
  const dir = path.join(__dirname, 'pages')
  const files = fs.readdirSync(dir).filter((file) => file.endsWith('.json'))
  assert.ok(files.length > 0)
  for (const file of files) assert.deepStrictEqual(specProblems(JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))), [], file)
})
