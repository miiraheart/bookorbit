/**
 * The shared browser helpers for the fork's checks on a release copy (screenshots, reader checks). Runs inside the
 * d3-shots container, where puppeteer lives under /usr/src/app. Refuses to start against anything but a copy.
 * Env: BASE_URL (the copy, http://<name>-app:3000), WUSER and WPW (the test account), OUTDIR (where shots and logs
 * go), PROFILE (optional, a fresh browser profile per run).
 */
const fs = require('fs')
const { assertCopyBase } = require('./copy-target.js')
const { navigationProblem } = require('./navigation.js')

const E = process['env']
const BASE = assertCopyBase(E.BASE_URL)
const OUT = E.OUTDIR || '/work/out'
const consoleLog = {}
let currentTag = 'init'

function tag(name) {
  currentTag = name
  consoleLog[name] = consoleLog[name] || []
}

async function launch(width, height, mobile = false) {
  const puppeteer = require('/usr/src/app/node_modules/puppeteer')
  const browser = await puppeteer.launch({
    executablePath: '/usr/bin/google-chrome',
    headless: 'new',
    userDataDir: '/work/profile-reader-' + (mobile ? 'm' : 'd') + (E.PROFILE ? '-' + E.PROFILE : ''),
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--lang=en-US',
      '--autoplay-policy=no-user-gesture-required',
      ...(mobile ? [] : ['--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4', `--window-size=${width},${height + 77}`]),
    ],
    defaultViewport: mobile ? undefined : null,
  })
  const page = await browser.newPage()
  if (mobile) await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile })
  console.log('viewport', await page.evaluate(() => `${innerWidth}x${innerHeight} hover=${matchMedia('(hover: hover)').matches}`))
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') (consoleLog[currentTag] ||= []).push(`${m.type()}: ${m.text().slice(0, 300)}`)
  })
  page.on('pageerror', (e) => (consoleLog[currentTag] ||= []).push(`pageerror: ${String(e.message).slice(0, 300)}`))
  page.on('requestfailed', (r) => (consoleLog[currentTag] ||= []).push(`requestfailed: ${r.url().replace(BASE, '').slice(0, 160)} ${r.failure()?.errorText}`))
  page.on('response', (r) => {
    if (r.status() >= 400 && r.url().startsWith(BASE)) (consoleLog[currentTag] ||= []).push(`http ${r.status()}: ${r.request().method()} ${r.url().replace(BASE, '').slice(0, 160)}`)
  })
  return { browser, page }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function open(page, path) {
  const before = page.url()
  let error, status
  try {
    status = (await page.goto(BASE + path, { waitUntil: 'networkidle2', timeout: 45000 }))?.status()
  } catch (caught) {
    error = caught
  }
  await sleep(1200)
  return navigationProblem({ error, status, url: page.url(), before, target: BASE + path })
}

/** Opens a page of the copy, signing in when asked to. Returns why the page did not open, or null when it did. */
async function go(page, path) {
  let problem = await open(page, path)
  if (page.url().includes('/login')) {
    await login(page)
    problem = await open(page, path)
    if (!problem && page.url().includes('/login')) problem = 'the test account could not sign in'
  }
  if (problem) (consoleLog[currentTag] ||= []).push('goto: ' + problem)
  return problem
}

async function login(page) {
  await page.waitForSelector('input[type=password]', { timeout: 20000 })
  const user = await page.$('input[autocomplete=username], input[name=username], input[type=text], input[type=email]')
  await user.click({ clickCount: 3 })
  await user.type(E.WUSER)
  const pw = await page.$('input[type=password]')
  await pw.type(E.WPW)
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 30000 }).catch(() => {}), pw.press('Enter')])
  await sleep(1500)
}

async function shot(page, name, opts = {}) {
  await page.screenshot({ path: `${OUT}/${name}.png`, captureBeyondViewport: false, ...opts })
  console.log('shot', name)
}

async function shotEl(page, handle, name, pad = 16) {
  const box = await handle.boundingBox()
  if (!box) return shot(page, name)
  const vp = page.viewport() ?? (await page.evaluate(() => ({ width: innerWidth, height: innerHeight })))
  const x = Math.max(0, box.x - pad)
  const y = Math.max(0, box.y - pad)
  await shot(page, name, { clip: { x, y, width: Math.min(vp.width - x, box.width + pad * 2), height: box.height + pad * 2 } })
}

function saveConsole(file) {
  const prev = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}
  fs.writeFileSync(file, JSON.stringify({ ...prev, ...consoleLog }, null, 1))
}

async function buttons(page, scope = 'body') {
  return page.$$eval(`${scope} button, ${scope} a, ${scope} [role=menuitem]`, (els) =>
    els
      .filter((e) => e.offsetParent !== null)
      .map((e) => `${e.tagName.toLowerCase()}|${(e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 50)}|${e.getAttribute('aria-label') || ''}|${e.getAttribute('data-test') || e.getAttribute('data-testid') || ''}|${e.getAttribute('title') || ''}`)
      .filter((s) => !/^a\|\|\|\|$/.test(s)),
  )
}

/** Switches the app language the way a person does (Settings, Appearance, Language); the account keeps it. */
async function setLanguage(page, locale) {
  const problem = await go(page, '/settings/appearance/language')
  if (problem) return { locale, lang: problem, ok: false }
  const trigger = await page.waitForSelector('[data-testid="settings-language-trigger"]', { timeout: 15000 }).catch(() => null)
  if (!trigger) return { locale, lang: null, ok: false }
  await trigger.click()
  await sleep(800)
  const option = await page.waitForSelector(`button:has(> span[lang="${locale}"])`, { timeout: 8000 }).catch(() => null)
  if (option) {
    await option.click()
    await sleep(3500)
  }
  const lang = await currentLanguage(page)
  return { locale, lang, ok: lang === locale }
}

async function currentLanguage(page) {
  return page.evaluate(() => document.documentElement.lang)
}

const MODE_ICONS = { light: 'sun', dark: 'moon', system: 'monitor' }

/** The account's colour scheme as stored by the app: light, dark or system. */
async function colorMode(page) {
  return page.evaluate(() => {
    try {
      return JSON.parse(localStorage.getItem('theme') ?? '"system"')
    } catch {
      return localStorage.getItem('theme') ?? 'system'
    }
  })
}

/**
 * Light, dark or system the way a person picks it (Settings, Appearance), which the account keeps, so a later page
 * load and the server sync agree. Says whether the page really is in that mode.
 */
async function setColorMode(page, mode) {
  if (await go(page, '/settings/appearance')) return { mode, ok: false }
  const button = await page.waitForSelector(`button:has(svg[class*="lucide-${MODE_ICONS[mode]}"])`, { timeout: 15000 }).catch(() => null)
  if (!button) return { mode, ok: false }
  await button.click()
  await sleep(1500)
  const dark = await page.evaluate(() => document.documentElement.classList.contains('dark'))
  return { mode, ok: (await colorMode(page)) === mode && (mode === 'system' || dark === (mode === 'dark')) }
}

module.exports = { launch, go, login, shot, shotEl, sleep, tag, saveConsole, buttons, setLanguage, currentLanguage, setColorMode, colorMode, consoleLog, BASE, OUT }
