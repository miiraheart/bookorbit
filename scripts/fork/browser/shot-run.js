/**
 * The run of one page list: every shot of the plan, what went wrong with each, and the account's own language and
 * colour scheme put back. The browser comes in from outside (lib-browser.js in a real run), so the run is checked
 * without one. The account keeps both settings and a page step may change them, so what is really set is read before
 * each shot, and both are put back after every width whatever the shots did.
 */
const { shotPlan, WIDTHS } = require('./shot-spec.js')

async function runStep(browser, page, step) {
  if (step.wait) return browser.sleep(step.wait)
  if (step.press) return page.keyboard.press(step.press)
  if (step.scrollTo) {
    const found = await page.evaluate((css) => {
      const el = document.querySelector(css)
      el?.scrollIntoView({ block: 'center' })
      return !!el
    }, step.scrollTo)
    if (!found) throw new Error(`nothing matches ${step.scrollTo}`)
    return browser.sleep(400)
  }
  if (step.click) {
    await page.click(step.click)
    return browser.sleep(600)
  }
  const clicked = await page.evaluate((text) => {
    const el = Array.from(document.querySelectorAll('button, a, [role="button"], [role="tab"]')).find((candidate) => candidate.innerText.trim() === text)
    el?.click()
    return !!el
  }, step.clickText)
  if (!clicked) throw new Error(`no button or link reads "${step.clickText}"`)
  return browser.sleep(600)
}

async function takeShot(browser, page, entry) {
  browser.tag(entry.file)
  const result = { file: entry.file, path: entry.page.path, language: entry.language, mode: entry.mode, width: entry.width, steps: [] }
  try {
    if ((await browser.currentLanguage(page).catch(() => null)) !== entry.language) {
      const switched = await browser.setLanguage(page, entry.language)
      if (!switched.ok) throw new Error(`the app did not switch to ${entry.language} (lang ${switched.lang})`)
    }
    if ((await browser.colorMode(page).catch(() => null)) !== entry.mode) {
      const switched = await browser.setColorMode(page, entry.mode)
      if (!switched.ok) throw new Error(`the app did not switch to ${entry.mode}`)
    }
    const problem = await browser.go(page, entry.page.path)
    if (problem) result.navigation = problem
    if (entry.page.waitFor) {
      result.waitFor = await page
        .waitForSelector(entry.page.waitFor, { timeout: 20000 })
        .then(() => true)
        .catch(() => false)
    }
    for (const step of entry.page.steps ?? []) {
      await runStep(browser, page, step)
        .then(() => result.steps.push({ step, ok: true }))
        .catch((error) => result.steps.push({ step, ok: false, error: error.message }))
    }
    if (entry.page.absent) result.absent = await page.evaluate((css) => !document.querySelector(css), entry.page.absent)
    result.landed = page.url()
    await browser.shot(page, entry.file)
    result.shot = true
  } catch (error) {
    result.shot = false
    result.error = error.message
  }
  result.logged = browser.consoleLog[entry.file] ?? []
  return { ...result, ok: result.shot && !result.navigation && result.waitFor !== false && result.absent !== false && result.steps.every((step) => step.ok) }
}

async function putBack(browser, page, start) {
  const mode = await browser.setColorMode(page, start.mode).catch((error) => ({ ok: false, error: error.message }))
  const language = await browser.setLanguage(page, start.language).catch((error) => ({ ok: false, lang: error.message }))
  const problems = []
  if (!mode.ok) problems.push(`the colour scheme was not put back to ${start.mode}${mode.error ? ` (${mode.error})` : ''}`)
  if (!language.ok) problems.push(`the language was not put back to ${start.language} (${language.lang})`)
  return problems
}

/** Every shot of one width, added to `results` as it is taken. Returns the problems that are not one shot's own. */
async function runWidth(browser, width, shots, results, log) {
  const problems = []
  const { browser: instance, page } = await browser.launch(width, WIDTHS[width].height, WIDTHS[width].mobile)
  try {
    const problem = await browser.go(page, '/')
    if (problem) throw new Error(`the copy did not open: ${problem}`)
    const start = { language: await browser.currentLanguage(page), mode: await browser.colorMode(page) }
    try {
      for (const entry of shots) {
        const result = await takeShot(browser, page, entry)
        results.push(result)
        const { navigation, waitFor, absent, error } = result
        log(result.ok ? 'ok  ' : 'FAIL', entry.file, result.ok ? '' : JSON.stringify({ navigation, waitFor, absent, error, steps: result.steps.filter((step) => !step.ok) }))
      }
    } finally {
      problems.push(...(await putBack(browser, page, start)))
    }
  } catch (error) {
    problems.push(error.message)
  } finally {
    await instance.close().catch((error) => problems.push(`the browser did not close: ${error.message}`))
  }
  return problems
}

/** Runs the list and hands the outcome to `write` even when a width fails: what was shot before it is kept. */
async function runShots({ spec, browser, write, log = console.log }) {
  const plan = shotPlan(spec)
  const results = []
  const problems = []
  for (const width of Object.keys(WIDTHS).map(Number)) {
    const shots = plan.filter((entry) => entry.width === width)
    if (shots.length === 0) continue
    const found = await runWidth(browser, width, shots, results, log).catch((error) => [error.message])
    for (const problem of found) log('FAIL', `width ${width}:`, problem)
    problems.push(...found.map((problem) => ({ width, problem })))
  }
  const failures = results.filter((result) => !result.ok).length
  write({ spec: spec.name, planned: plan.length, results, problems })
  log('result', JSON.stringify({ spec: spec.name, planned: plan.length, shots: results.length, failures, problems: problems.length }))
  return failures === 0 && problems.length === 0 && results.length === plan.length
}

module.exports = { runShots }
