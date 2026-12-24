/**
 * The list of pages a screenshot run takes, read from a JSON file in scripts/fork/browser/pages. Pure, so it is
 * checked without a browser (`node --test scripts/fork/browser/shot-spec.test.js`).
 *
 * {
 *   "name": "pr132-reader-wording",
 *   "pages": [
 *     { "name": "ebook-settings", "path": "/settings/reader/ebook", "waitFor": "select",
 *       "steps": [{ "scrollTo": "select[aria-labelledby]" }] }
 *   ]
 * }
 *
 * "waitFor" is a css selector that only the thing being shown matches, "absent" one that must match nothing once the
 * page has loaded and its steps have run. A step is one of: { "click": css }, { "clickText": text }, { "scrollTo": css }, { "press": key }, { "wait": ms }.
 * Every page is shot at both widths, in both colour modes and both languages unless it narrows them with
 * "widths", "modes" or "languages".
 */
const WIDTHS = { 390: { height: 844, mobile: true }, 1440: { height: 900, mobile: false } }
const MODES = ['light', 'dark']
const LANGUAGES = ['en', 'fr']
const STEP_KINDS = ['click', 'clickText', 'scrollTo', 'press', 'wait']
const NAME = /^[a-z0-9][a-z0-9-]{0,60}$/
const isName = (value) => typeof value === 'string' && NAME.test(value)

function specProblems(spec) {
  const problems = []
  if (!spec || typeof spec !== 'object') return ['the spec is not an object']
  if (!isName(spec.name)) problems.push('name: lowercase letters, digits and dashes')
  if (!Array.isArray(spec.pages) || spec.pages.length === 0) return [...problems, 'pages: at least one page']
  const seen = new Set()
  spec.pages.forEach((page, index) => {
    const at = `pages[${index}]`
    if (!isName(page?.name)) problems.push(`${at}.name: lowercase letters, digits and dashes`)
    else if (seen.has(page.name)) problems.push(`${at}.name: ${page.name} is used twice`)
    else seen.add(page.name)
    if (typeof page?.path !== 'string' || !page.path.startsWith('/') || page.path.startsWith('//')) problems.push(`${at}.path: a path on the copy, starting with /`)
    if (page?.waitFor !== undefined && typeof page.waitFor !== 'string') problems.push(`${at}.waitFor: a css selector`)
    if (page?.absent !== undefined && typeof page.absent !== 'string') problems.push(`${at}.absent: a css selector`)
    for (const [key, allowed] of [
      ['widths', Object.keys(WIDTHS).map(Number)],
      ['modes', MODES],
      ['languages', LANGUAGES],
    ]) {
      if (page?.[key] === undefined) continue
      if (!Array.isArray(page[key]) || page[key].length === 0 || page[key].some((value) => !allowed.includes(value))) problems.push(`${at}.${key}: some of ${allowed.join(', ')}`)
    }
    ;(page?.steps ?? []).forEach((step, stepIndex) => {
      const kinds = Object.keys(step ?? {})
      if (kinds.length !== 1 || !STEP_KINDS.includes(kinds[0])) problems.push(`${at}.steps[${stepIndex}]: one of ${STEP_KINDS.join(', ')}`)
      else if (kinds[0] === 'wait' ? !(Number.isInteger(step.wait) && step.wait > 0 && step.wait <= 30000) : typeof step[kinds[0]] !== 'string') problems.push(`${at}.steps[${stepIndex}]: bad value`)
    })
  })
  return problems
}

/** Every shot of a spec, languages outermost so the account's language changes as few times as possible. */
function shotPlan(spec) {
  const plan = []
  for (const language of LANGUAGES) {
    for (const width of Object.keys(WIDTHS).map(Number)) {
      for (const mode of MODES) {
        for (const page of spec.pages) {
          if (page.languages && !page.languages.includes(language)) continue
          if (page.widths && !page.widths.includes(width)) continue
          if (page.modes && !page.modes.includes(mode)) continue
          plan.push({ page, language, width, mode, file: `${page.name}-${width}-${mode}-${language}` })
        }
      }
    }
  }
  return plan
}

module.exports = { WIDTHS, MODES, LANGUAGES, specProblems, shotPlan }
