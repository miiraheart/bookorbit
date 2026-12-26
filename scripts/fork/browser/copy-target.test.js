// Run with: node --test scripts/fork/browser/copy-target.test.js
const test = require('node:test')
const assert = require('node:assert')
const { assertCopyBase, copyTargetProblem } = require('./copy-target.js')

test('a release copy container is accepted', () => {
  assert.strictEqual(copyTargetProblem('http://rel8-app:3000'), null)
  assert.strictEqual(assertCopyBase('http://rel8-app:3000/'), 'http://rel8-app:3000')
})

test('the live app is refused under every name it has', () => {
  for (const base of ['http://bookorbit:3000', 'http://bookorbit-app:3000', 'http://bookorbit-db:3000']) {
    assert.match(copyTargetProblem(base), /live app/)
    assert.throws(() => assertCopyBase(base), /refused/)
  }
})

test('an address with more than the copy itself is refused', () => {
  for (const extra of ['/x', '?x=1', '#x', '/x?y=1']) assert.match(copyTargetProblem('http://rel8-app:3000' + extra), /address alone/, extra)
  assert.match(copyTargetProblem('http://someone:secret@rel8-app:3000'), /address alone/)
})

test('anything that is not a copy container is refused', () => {
  for (const base of ['https://books.example.org', 'http://rel8-app:8080', 'http://localhost:3000', 'http://rel8:3000', '', undefined]) {
    assert.notStrictEqual(copyTargetProblem(base), null, String(base))
  }
})
