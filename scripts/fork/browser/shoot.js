/**
 * Takes the screenshots of one page list (scripts/fork/browser/pages/<list>.json) on a release copy: every page at
 * 390 and 1440 px, light and dark, English and French, into OUTDIR as <page>-<width>-<mode>-<language>.png, with
 * shots.json saying for each shot what loaded, which step failed and which errors the page logged, and what went
 * wrong outside a single shot (a width that did not start, a setting that was not put back).
 * Started by run-shots.sh inside the d3-shots container. Env: BASE_URL, WUSER, WPW, OUTDIR, SPEC (the list's path).
 * The run itself is in shot-run.js. Exits 1 when a shot is missing or failed, or anything else went wrong.
 */
const fs = require('fs')
const { specProblems } = require('./shot-spec.js')
const { runShots } = require('./shot-run.js')
const browser = require('./lib-browser.js')

const spec = JSON.parse(fs.readFileSync(process['env'].SPEC, 'utf8'))
const problems = specProblems(spec)
if (problems.length > 0) {
  console.log('refused: the page list is not valid:\n' + problems.join('\n'))
  process.exit(2)
}

runShots({ spec, browser, write: (outcome) => fs.writeFileSync(`${browser.OUT}/shots.json`, JSON.stringify(outcome, null, 1)) }).then((ok) => {
  process.exitCode = ok ? 0 : 1
})
