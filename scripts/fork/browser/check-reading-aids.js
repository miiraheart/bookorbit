/*
 * Reading aids checked in a real browser on a release copy: line length, page columns, the reading ruler,
 * read-along follow, and reduced motion. The gate has no browser; this runs per release copy.
 *
 * Env: WUSER, WPW, BASE_URL, MODE (d|m), CASE, RUN, OUTDIR, BOOK, FILE, SECTION (a narrated chapter).
 * CASE is one of: lines-scrolled, lines-paged, columns, ruler, follow, follow-reduced. The runner
 * (run-on-copy.sh) writes the account's epub reader defaults for the case into the copy's database before
 * each run: the reader loads them from the server when a book opens.
 * Output: "fact <mode> <name> <json>" lines, "shot <name>" lines, and "result"; exit 1 when a rule failed.
 */
const { launch, go, shot, sleep, tag, saveConsole } = require('./lib-browser.js')
const fs = require('fs')

const E = process['env']
const mobile = E.MODE === 'm'
const P = mobile ? 'phone' : 'desktop'
const RUN = E.RUN || 'aids'
const CASE = E.CASE || 'lines-scrolled'
const [W, H] = mobile ? [390, 844] : [1440, 900]
const LINE_CHARS = 30
const facts = []
let failures = 0

function fact(name, value, pass) {
  const entry = pass === undefined ? value : { pass: !!pass, ...(value && typeof value === 'object' && !Array.isArray(value) ? value : { value }) }
  if (pass !== undefined && !pass) failures++
  facts.push({ name, value: entry })
  console.log('fact', P, `${CASE}: ${name}`, JSON.stringify(entry))
}

// A busy server can miss one navigation: three tries, as the other release checks do.
async function openBook(page) {
  for (let attempt = 1; ; attempt++) {
    await go(page, `/read/${E.BOOK}/${E.FILE}?format=epub`)
    const open = await page
      .waitForSelector('foliate-view', { timeout: 30000 })
      .then(() => true)
      .catch(() => false)
    if (open) break
    if (attempt === 3) throw new Error('the book did not open in three tries')
    console.log('NOTE book did not open, retry', attempt)
  }
  await sleep(5000)
  await page.evaluate((s) => document.querySelector('foliate-view').goTo(Number(s)), E.SECTION)
  await sleep(3000)
}

/**
 * The widest line of the longest visible paragraphs, against LINE_CHARS times the width of the digit 0 in
 * the paragraph's own font (the unit the limit is set in, CSS ch). Average letters are narrower than 0, so
 * a line can hold more than LINE_CHARS characters and still keep to the limit.
 */
async function lineWidths(page, chars) {
  return page.evaluate((chars) => {
    const view = document.querySelector('foliate-view')
    let widest = 0
    let limit = 0
    let lines = 0
    for (const { doc } of view.renderer.getContents()) {
      if (!doc) continue
      const paragraphs = Array.from(doc.querySelectorAll('p')).filter((p) => (p.textContent || '').trim().length > 200).slice(0, 4)
      for (const p of paragraphs) {
        const probe = doc.createElement('span')
        probe.textContent = '0'.repeat(chars)
        probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;letter-spacing:inherit;word-spacing:inherit'
        p.appendChild(probe)
        limit = Math.max(limit, probe.getBoundingClientRect().width)
        probe.remove()
        const range = doc.createRange()
        range.selectNodeContents(p)
        const rows = new Map()
        for (const rect of range.getClientRects()) {
          if (rect.width === 0) continue
          const top = Math.round(rect.top)
          const row = rows.get(top) ?? { left: rect.left, right: rect.right }
          rows.set(top, { left: Math.min(row.left, rect.left), right: Math.max(row.right, rect.right) })
        }
        for (const row of rows.values()) {
          lines++
          widest = Math.max(widest, row.right - row.left)
        }
      }
    }
    return { lines, widestLine: Math.round(widest), limitWidth: Math.round(limit) }
  }, chars)
}

/** Distinct column starts of visible text, in window coordinates. */
async function visibleColumns(page) {
  return page.evaluate(() => {
    const view = document.querySelector('foliate-view')
    const box = view.getBoundingClientRect()
    const lefts = new Set()
    for (const { doc } of view.renderer.getContents()) {
      if (!doc) continue
      const frame = doc.defaultView.frameElement.getBoundingClientRect()
      for (const p of doc.querySelectorAll('p')) {
        for (const rect of p.getClientRects()) {
          const left = frame.left + rect.left
          if (left >= box.left - 2 && left + rect.width <= box.right + 2 && rect.height > 0) lefts.add(Math.round(left / 20) * 20)
        }
      }
    }
    const renderer = {}
    for (const name of ['flow', 'max-column-count', 'max-inline-size', 'gap', 'margin']) renderer[name] = view.renderer.getAttribute(name)
    return { columns: lefts.size, lefts: Array.from(lefts).sort((a, b) => a - b), viewWidth: Math.round(box.width), viewHeight: Math.round(box.height), renderer }
  })
}

async function rulerState(page) {
  return page.evaluate(() => {
    const band = document.querySelector('[data-testid="reading-ruler-band"]')
    if (!band) return { band: null }
    const b = band.getBoundingClientRect()
    const view = document.querySelector('foliate-view')
    let onALine = false
    for (const { doc } of view.renderer.getContents()) {
      if (!doc?.body) continue
      const frame = doc.defaultView.frameElement.getBoundingClientRect()
      // Every line of text counts: a chapter heading or a drop cap line is a line the ruler can rest on.
      const range = doc.createRange()
      range.selectNodeContents(doc.body)
      for (const rect of range.getClientRects()) {
        const middle = frame.top + rect.top + rect.height / 2
        const left = frame.left + rect.left
        if (rect.width > 0 && middle >= b.top && middle <= b.bottom && left < b.right && left + rect.width > b.left) onALine = true
      }
    }
    return { band: { top: Math.round(b.top), height: Math.round(b.height), width: Math.round(b.width) }, onALine, viewportHeight: innerHeight }
  })
}

/** Where the narrated sentence sits in the reading area, as a share of its height (0.5 = middle). */
async function narratedPlace(page) {
  return page.evaluate(() => {
    const view = document.querySelector('foliate-view')
    const box = view.getBoundingClientRect()
    for (const { doc } of view.renderer.getContents()) {
      if (!doc) continue
      const el = doc.querySelector('.bo-read-along-sentence')
      const rect = el?.getClientRects()[0]
      if (!rect) continue
      const frame = doc.defaultView.frameElement.getBoundingClientRect()
      const middle = frame.top + rect.top + rect.height / 2
      return { share: Math.round(((middle - box.top) / box.height) * 100) / 100, text: (el.textContent || '').trim().slice(0, 40) }
    }
    return null
  })
}

/** Samples the scrolled view's offset every frame and returns the longest run of frames it kept moving. */
async function longestMove(page, ms) {
  return page.evaluate(
    (ms) =>
      new Promise((resolve) => {
        const renderer = document.querySelector('foliate-view').renderer
        const samples = []
        const end = performance.now() + ms
        const step = () => {
          samples.push(renderer.start ?? 0)
          if (performance.now() < end) requestAnimationFrame(step)
          else {
            let longest = 0
            let run = 0
            let moves = 0
            for (let i = 1; i < samples.length; i++) {
              if (Math.abs(samples[i] - samples[i - 1]) > 0.5) {
                if (run === 0) moves++
                run++
                longest = Math.max(longest, run)
              } else run = 0
            }
            resolve({ frames: samples.length, moves, longestMoveFrames: longest })
          }
        }
        requestAnimationFrame(step)
      }),
    ms,
  )
}

async function startNarration(page) {
  await page.evaluate((s) => document.querySelector('foliate-view').mediaOverlay.start(Number(s), (_, n) => n === 20), E.SECTION)
  await sleep(4000)
}

const CASES = {
  async 'lines-scrolled'(page) {
    const lines = await lineWidths(page, LINE_CHARS)
    fact(`no line wider than ${LINE_CHARS} ch in the scrolled view`, lines, lines.lines > 0 && lines.widestLine <= lines.limitWidth * 1.05 && lines.widestLine >= lines.limitWidth * 0.6)
  },
  async 'lines-paged'(page) {
    const lines = await lineWidths(page, LINE_CHARS)
    fact(`no line wider than ${LINE_CHARS} ch on a page`, lines, lines.lines > 0 && lines.widestLine <= lines.limitWidth * 1.05 && lines.widestLine >= lines.limitWidth * 0.6)
  },
  async columns(page) {
    const columns = await visibleColumns(page)
    fact(mobile ? 'one column on a phone' : 'two columns side by side on a wide screen', columns, columns.columns === (mobile ? 1 : 2))
  },
  async ruler(page) {
    const first = await rulerState(page)
    fact('the ruler band shows over a line of text', first, !!first.band && first.band.height > 0 && first.onALine)
    await page.evaluate(() => document.querySelector('foliate-view').next())
    await sleep(2500)
    const next = await rulerState(page)
    fact('it is still over a line of text after turning the page', next, !!next.band && next.onALine)
  },
  async follow(page) {
    await startNarration(page)
    const a = await narratedPlace(page)
    fact('the narrated sentence sits in the middle of the reading area', a, !!a && a.share >= 0.3 && a.share <= 0.7)
    const motion = await longestMove(page, 8000)
    const b = await narratedPlace(page)
    fact('it is still in the middle after the narration moved on', { ...b, motion }, !!b && b.share >= 0.3 && b.share <= 0.7)
    fact('following scrolls smoothly when motion is allowed', motion, motion.moves === 0 || motion.longestMoveFrames >= 3)
  },
  async 'follow-reduced'(page) {
    await startNarration(page)
    const motion = await longestMove(page, 8000)
    const place = await narratedPlace(page)
    fact('with reduced motion the narrated sentence still sits in the middle', place, !!place && place.share >= 0.3 && place.share <= 0.7)
    fact('with reduced motion each follow move is a jump, not an animation', motion, motion.longestMoveFrames <= 2)
    const transition = await page.evaluate(() => {
      const player = document.querySelector('[data-testid="narration-chapter-position"]')?.closest('.fixed')
      if (!player) return null
      const style = getComputedStyle(player)
      return { property: style.transitionProperty, duration: style.transitionDuration }
    })
    fact(
      'with reduced motion the narration player does not animate',
      { transition },
      transition !== null && (transition.property === 'none' || transition.duration.split(',').every((d) => parseFloat(d) === 0)),
    )
  },
}

;(async () => {
  const { browser, page } = await launch(W, H, mobile)
  try {
    tag(CASE)
    if (CASE === 'follow-reduced') await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
    await go(page, '/')
    await openBook(page)
    if (!CASES[CASE]) throw new Error(`unknown CASE ${CASE}`)
    await CASES[CASE](page)
    await shot(page, `${RUN}-${P}-${CASE}`)
  } catch (e) {
    fact('run', { error: e.message }, false)
  } finally {
    fs.writeFileSync(`${E.OUTDIR || '/work/out'}/facts-aids-${RUN}-${P}-${CASE}.json`, JSON.stringify(facts, null, 1))
    saveConsole(`${E.OUTDIR || '/work/out'}/console-aids-${RUN}-${P}-${CASE}.json`)
    await browser.close()
    console.log('result', P, CASE, JSON.stringify({ failures, facts: facts.length }))
    process.exitCode = failures > 0 ? 1 : 0
  }
})()
