/**
 * Takes the screenshots of one page list (scripts/fork/browser/pages/<list>.json) on a release copy: every page at
 * 390 and 1440 px, light and dark, English and French, into OUTDIR as <page>-<width>-<mode>-<language>.png, with
 * shots.json saying for each shot what loaded, which step failed and which errors the page logged.
 * Started by run-shots.sh inside the d3-shots container. Env: BASE_URL, WUSER, WPW, OUTDIR, SPEC (the list's path).
 * The account's language and colour scheme are put back to what they were in the end, whatever happens.
 */
const fs = require('fs')
const { specProblems, shotPlan, WIDTHS } = require('./shot-spec.js')
const { launch, go, shot, sleep, tag, consoleLog, setLanguage, setColorMode, colorMode, OUT } = require('./lib-browser.js')

const spec = JSON.parse(fs.readFileSync(process['env'].SPEC, 'utf8'))
const problems = specProblems(spec)
if (problems.length > 0) {
  console.log('refused: the page list is not valid:\n' + problems.join('\n'))
  process.exit(2)
}

async function runStep(page, step) {
  if (step.wait) return sleep(step.wait)
  if (step.press) return page.keyboard.press(step.press)
  if (step.scrollTo) {
    const found = await page.evaluate((css) => {
      const el = document.querySelector(css)
      el?.scrollIntoView({ block: 'center' })
      return !!el
    }, step.scrollTo)
    if (!found) throw new Error(`nothing matches ${step.scrollTo}`)
    return sleep(400)
  }
  if (step.click) {
    await page.click(step.click)
    return sleep(600)
  }
  const clicked = await page.evaluate((text) => {
    const el = Array.from(document.querySelectorAll('button, a, [role="button"], [role="tab"]')).find((candidate) => candidate.innerText.trim() === text)
    el?.click()
    return !!el
  }, step.clickText)
  if (!clicked) throw new Error(`no button or link reads "${step.clickText}"`)
  return sleep(600)
}

;(async () => {
  const plan = shotPlan(spec)
  const results = []
  let failures = 0
  for (const width of Object.keys(WIDTHS).map(Number)) {
    const shots = plan.filter((entry) => entry.width === width)
    if (shots.length === 0) continue
    const { browser, page } = await launch(width, WIDTHS[width].height, WIDTHS[width].mobile)
    await go(page, '/')
    const startLanguage = await page.evaluate(() => document.documentElement.lang)
    const startMode = await colorMode(page)
    let language = startLanguage
    let mode = null
    try {
      for (const entry of shots) {
        tag(entry.file)
        const result = { file: entry.file, path: entry.page.path, language: entry.language, mode: entry.mode, width, steps: [] }
        try {
          if (language !== entry.language) {
            const switched = await setLanguage(page, entry.language)
            if (!switched.ok) throw new Error(`the app did not switch to ${entry.language} (lang ${switched.lang})`)
            language = entry.language
          }
          if (mode !== entry.mode) {
            const switched = await setColorMode(page, entry.mode)
            if (!switched.ok) throw new Error(`the app did not switch to ${entry.mode}`)
            mode = entry.mode
          }
          await go(page, entry.page.path)
          if (entry.page.waitFor) {
            result.waitFor = await page
              .waitForSelector(entry.page.waitFor, { timeout: 20000 })
              .then(() => true)
              .catch(() => false)
          }
          for (const step of entry.page.steps ?? []) {
            await runStep(page, step)
              .then(() => result.steps.push({ step, ok: true }))
              .catch((error) => result.steps.push({ step, ok: false, error: error.message }))
          }
          await shot(page, entry.file)
          result.shot = true
        } catch (error) {
          result.shot = false
          result.error = error.message
        }
        result.logged = consoleLog[entry.file] ?? []
        const ok = result.shot && result.waitFor !== false && result.steps.every((step) => step.ok)
        if (!ok) failures++
        console.log(ok ? 'ok  ' : 'FAIL', entry.file, ok ? '' : JSON.stringify({ waitFor: result.waitFor, error: result.error, steps: result.steps.filter((step) => !step.ok) }))
        results.push({ ...result, ok })
      }
    } finally {
      if (mode !== null && mode !== startMode) {
        const back = await setColorMode(page, startMode).catch(() => ({ ok: false }))
        console.log('colour scheme put back to', startMode, back.ok ? 'ok' : 'FAILED')
      }
      if (language !== startLanguage && startLanguage) {
        const back = await setLanguage(page, startLanguage).catch((error) => ({ ok: false, lang: error.message }))
        console.log('language put back to', startLanguage, back.ok ? 'ok' : `FAILED (${back.lang})`)
      }
      await browser.close()
    }
  }
  fs.writeFileSync(`${OUT}/shots.json`, JSON.stringify({ spec: spec.name, results }, null, 1))
  console.log('result', JSON.stringify({ spec: spec.name, shots: results.length, failures }))
  process.exitCode = failures > 0 ? 1 : 0
})()
