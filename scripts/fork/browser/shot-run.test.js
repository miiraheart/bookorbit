// Run with: node --test scripts/fork/browser/shot-run.test.js
const test = require('node:test')
const assert = require('node:assert')
const path = require('path')
const { execFileSync } = require('node:child_process')
const { navigationProblem } = require('./navigation.js')
const { runShots } = require('./shot-run.js')

const SPEC = { name: 'run', pages: [{ name: 'home', path: '/home', languages: ['en'], modes: ['light'] }] }

/** A browser on an account that keeps its language and colour scheme; each case overrides what goes wrong. */
function fakeBrowser(account, overrides = {}) {
  const page = { waitForSelector: async () => {}, click: async () => {}, evaluate: async () => true, url: () => 'http://rel8-app:3000/home', keyboard: { press: async () => {} } }
  return {
    consoleLog: {},
    tag: () => {},
    sleep: async () => {},
    launch: async () => ({ page, browser: { close: async () => {} } }),
    go: async () => null,
    shot: async () => {},
    currentLanguage: async () => account.language,
    colorMode: async () => account.mode,
    setLanguage: async (_page, language) => ({ lang: (account.language = language), ok: true }),
    setColorMode: async (_page, mode) => ({ mode: (account.mode = mode), ok: true }),
    ...overrides,
  }
}

async function run(browser, spec = SPEC) {
  let outcome
  const ok = await runShots({ spec, browser, write: (value) => (outcome = value), log: () => {} })
  return { ok, outcome }
}

test('a run that goes well passes and gives the account its settings back', async () => {
  const account = { language: 'fr', mode: 'system' }
  const { ok, outcome } = await run(fakeBrowser(account))
  assert.strictEqual(ok, true)
  assert.strictEqual(outcome.results.length, 2)
  assert.deepStrictEqual(outcome.problems, [])
  assert.deepStrictEqual(account, { language: 'fr', mode: 'system' })
})

test('a page that did not open fails its shot', async () => {
  const { ok, outcome } = await run(fakeBrowser({ language: 'en', mode: 'light' }, { go: async (_page, to) => (to === '/home' ? 'net::ERR_ABORTED' : null) }))
  assert.strictEqual(ok, false)
  assert.ok(outcome.results.every((result) => !result.ok && result.navigation === 'net::ERR_ABORTED'))
})

test('a shot fails when what it waits for never shows, a step fails, or something that must be absent is there', async () => {
  const cases = [
    [{ waitFor: '.badge' }, { waitForSelector: async () => Promise.reject(new Error('timeout')) }],
    [{ steps: [{ click: '#gone' }] }, { click: async () => Promise.reject(new Error('no element')) }],
    [{ steps: [{ scrollTo: '#gone' }] }, { evaluate: async () => false }],
    [{ absent: '.badge' }, { evaluate: async () => false }],
  ]
  for (const [extra, broken] of cases) {
    const browser = fakeBrowser({ language: 'en', mode: 'light' })
    const pages = [{ ...SPEC.pages[0], widths: [390], ...extra }]
    assert.strictEqual((await run(browser, { name: 'run', pages })).ok, true, JSON.stringify(extra))
    Object.assign((await browser.launch()).page, broken)
    const { ok, outcome } = await run(browser, { name: 'run', pages })
    assert.strictEqual(ok, false, JSON.stringify(extra))
    assert.strictEqual(outcome.results[0].shot, true)
  }
})

test('the server guard refuses the live app, a live or host network and a name the browser would refuse', () => {
  const guard = (app, nets, health = 'healthy') => {
    const docker = 'docker() { case "$4" in *Networks*) echo "$NETS" ;; *) echo "$HEALTH" ;; esac; }'
    const script = `. "$1"; ${docker}; copy_guard "$2"`
    try {
      execFileSync('bash', ['-c', script, '_', path.join(__dirname, 'copy-guard.sh'), app], { env: { ...process['env'], NETS: nets, HEALTH: health } })
      return 'allowed'
    } catch {
      return 'refused'
    }
  }
  assert.strictEqual(guard('rel8-app', 'smoke-net '), 'allowed')
  for (const app of ['bookorbit', 'bookorbit-app', 'Rel8-app', 'a_b-app', 'rel8']) assert.strictEqual(guard(app, 'smoke-net '), 'refused', app)
  for (const nets of ['bookorbit_internal ', 'smoke-net t2_proxy ', 'host ']) assert.strictEqual(guard('rel8-app', nets), 'refused', nets)
  assert.strictEqual(guard('rel8-app', 'smoke-net ', 'starting'), 'refused')
})

test('a setting changed by a page step is put back', async () => {
  const account = { language: 'en', mode: 'light' }
  const browser = fakeBrowser(account)
  const { page } = await browser.launch()
  page.click = async () => Object.assign(account, { language: 'fr', mode: 'dark' })
  const seen = []
  browser.shot = async () => seen.push({ ...account })
  const pages = ['one', 'two'].map((name) => ({ ...SPEC.pages[0], name, widths: [390], steps: [{ click: '#toggle' }] }))
  browser.go = async (_page, to) => (to === '/' ? null : (seen.push({ before: { ...account } }), null))
  const { ok } = await run(browser, { name: 'run', pages })
  assert.strictEqual(ok, true)
  assert.deepStrictEqual(seen.filter((entry) => entry.before).map((entry) => entry.before), [{ language: 'en', mode: 'light' }, { language: 'en', mode: 'light' }])
  assert.deepStrictEqual(account, { language: 'en', mode: 'light' })
})

test('a switch that took hold but was reported as failed is put back', async () => {
  const account = { language: 'fr', mode: 'light' }
  const browser = fakeBrowser(account)
  browser.setLanguage = async (_page, language) => {
    account.language = language
    return { lang: language, ok: language === 'fr' }
  }
  const { ok } = await run(browser)
  assert.strictEqual(ok, false)
  assert.strictEqual(account.language, 'fr')
})

test('a setting that could not be put back fails the run and is written down', async () => {
  const account = { language: 'fr', mode: 'dark' }
  const browser = fakeBrowser(account)
  browser.setColorMode = async (_page, mode) => (mode === 'dark' ? { mode, ok: false } : { mode: (account.mode = mode), ok: true })
  const { ok, outcome } = await run(browser, { ...SPEC, pages: [{ ...SPEC.pages[0], widths: [390] }] })
  assert.strictEqual(ok, false)
  assert.ok(outcome.results.every((result) => result.ok))
  assert.match(outcome.problems[0].problem, /colour scheme was not put back to dark/)
})

test('a width that cannot start keeps what was shot before it', async () => {
  const browser = fakeBrowser({ language: 'en', mode: 'light' })
  const launch = browser.launch
  browser.launch = async (width) => {
    if (width === 1440) throw new Error('no browser')
    return launch(width)
  }
  const { ok, outcome } = await run(browser)
  assert.strictEqual(ok, false)
  assert.deepStrictEqual(outcome.results.map((result) => result.file), ['home-390-light-en'])
  assert.deepStrictEqual(outcome.problems, [{ width: 1440, problem: 'no browser' }])
})

test('a browser that does not close is a problem and the results are still written', async () => {
  const browser = fakeBrowser({ language: 'en', mode: 'light' })
  const { page } = await browser.launch()
  browser.launch = async () => ({ page, browser: { close: async () => Promise.reject(new Error('stuck')) } })
  const { ok, outcome } = await run(browser)
  assert.strictEqual(ok, false)
  assert.strictEqual(outcome.results.length, 2)
})

test('a page opened when the browser stands on it, and no error answer came back', () => {
  const target = 'http://rel8-app:3000/x'
  const before = 'http://rel8-app:3000/before'
  const timeout = Object.assign(new Error('Navigation timeout of 45000 ms exceeded'), { name: 'TimeoutError' })
  assert.strictEqual(navigationProblem({ status: 200, url: target, target }), null)
  assert.strictEqual(navigationProblem({ error: timeout, url: target, target }), null)
  assert.strictEqual(navigationProblem({ error: timeout, url: 'http://rel8-app:3000/x/first', before, target }), null)
  assert.match(navigationProblem({ error: timeout, url: before, before, target }), /timeout/)
  assert.match(navigationProblem({ error: timeout, url: 'chrome-error://chromewebdata/', before, target }), /timeout/)
  assert.match(navigationProblem({ error: new Error('net::ERR_CONNECTION_REFUSED'), url: target, target }), /REFUSED/)
  assert.match(navigationProblem({ status: 502, url: target, target }), /502/)
})

test('the account name is hidden from the log whatever characters it holds', () => {
  const hide = (name, text) => execFileSync('bash', ['-c', '. "$1" && hide_text "$2"', '_', path.join(__dirname, 'copy-guard.sh'), name], { input: text }).toString()
  assert.strictEqual(hide('alice/example', 'signed in as alice/example\nlast'), 'signed in as <user>\nlast\n')
  assert.strictEqual(hide('a.*[b]&', 'xx a.*[b]& a--b\n'), 'xx <user> a--b\n')
})
